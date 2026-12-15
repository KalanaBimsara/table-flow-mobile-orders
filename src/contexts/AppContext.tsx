import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { Order, OrderStatus, TableItem } from '@/types/order';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { calculateTableAdditionalCosts } from '@/lib/utils';
import { fetchOrderTablesByOrderIds } from '@/lib/fetchOrderTables';

interface AppContextType {
  orders: Order[];
  completedOrders: Order[];
  hasMoreCompleted: boolean;
  loadingMoreCompleted: boolean;
  addOrder: (order: Omit<Order, 'id' | 'status' | 'createdAt'>) => Promise<string | null>;
  editOrder: (orderId: string, orderData: Omit<Order, 'id' | 'status' | 'createdAt' | 'assignedTo' | 'completedAt'>) => Promise<boolean>;
  assignOrder: (orderId: string, assignedTo: string) => Promise<void>;
  completeOrder: (orderId: string) => Promise<void>;
  deleteOrder: (orderId: string) => Promise<boolean>;
  getFilteredOrders: (status?: OrderStatus, salesPersonName?: string) => Order[];
  getAssignedOrders: () => Order[];
  getDeliveryPersonName: (userId: string) => string | null;
  getSalesPersons: () => string[];
  loadMoreCompletedOrders: () => Promise<void>;
  refreshAll: () => Promise<void>;
}

interface DeliveryPerson {
  id: string;
  name: string | null;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const COMPLETED_ORDERS_PAGE_SIZE = 30;

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [completedOrders, setCompletedOrders] = useState<Order[]>([]);
  const [hasMoreCompleted, setHasMoreCompleted] = useState(true);
  const [loadingMoreCompleted, setLoadingMoreCompleted] = useState(false);
  const [completedOrdersOffset, setCompletedOrdersOffset] = useState(0);
  const [deliveryPeople, setDeliveryPeople] = useState<DeliveryPerson[]>([]);
  const { user, userRole, canViewAllOrders, permissionsLoaded } = useAuth();
  // Each fetch takes a number; a response is applied only if no newer fetch
  // started meanwhile. Without this, an "own orders only" response that
  // arrived late could overwrite the "all orders" list.
  const ordersRequest = useRef(0);
  const completedRequest = useRef(0);

  useEffect(() => {
    if (!user) {
      ordersRequest.current++;
      completedRequest.current++;
      setOrders([]);
      setCompletedOrders([]);
      return;
    }
    // Wait until we know whether this user may see all orders.
    if (!permissionsLoaded) return;
    fetchOrders();
    fetchCompletedOrders(true); // Fetch initial completed orders
    fetchDeliveryPeople();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, userRole, canViewAllOrders, permissionsLoaded]);

  const fetchDeliveryPeople = async () => {
    try {
      console.log("Fetching delivery people...");
      const { data, error } = await supabase
        .from('profiles')
        .select('id, name')
        .eq('role', 'delivery');
      
      if (error) {
        console.error('Error fetching delivery people:', error);
        return;
      }
      
      if (data) {
        console.log("Delivery people fetched:", data);
        setDeliveryPeople(data);
      } else {
        console.log("No delivery people found");
      }
    } catch (error) {
      console.error('Error fetching delivery people:', error);
    }
  };

  const fetchCompletedOrders = async (reset: boolean = false) => {
    if (!user) return;
    // "Load more" pages continue the current list; a reset starts a new one
    // and makes any page still in flight stale.
    const request = reset ? ++completedRequest.current : completedRequest.current;
    const isStale = () => request !== completedRequest.current;

    try {
      const offset = reset ? 0 : completedOrdersOffset;
      
      let query = supabase
        .from('orders')
        .select('*')
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })
        .range(offset, offset + COMPLETED_ORDERS_PAGE_SIZE - 1);

      // Apply role-based filtering
      if (userRole === 'customer') {
        query = query.eq('created_by', user.id);
      } else if (userRole === 'delivery') {
        query = query.eq('delivery_person_id', user.id);
      } else if (!canViewAllOrders) {
        query = query.eq('created_by', user.id);
      }

      const { data: ordersData, error: ordersError } = await query;
      if (isStale()) return;

      if (ordersError) {
        console.error('Error fetching completed orders:', ordersError);
        return;
      }

      if (!ordersData || ordersData.length === 0) {
        if (reset) {
          setCompletedOrders([]);
        }
        setHasMoreCompleted(false);
        return;
      }

      // Check if there are more orders to load
      setHasMoreCompleted(ordersData.length === COMPLETED_ORDERS_PAGE_SIZE);

      // Fetch related tables
      const orderIds = ordersData.map(order => order.id).filter(id => id != null);
      
      let tablesData: any[] = [];
      if (orderIds.length > 0) {
        const { data, error: tablesError } = await fetchOrderTablesByOrderIds(orderIds);

        if (!tablesError && data) {
          tablesData = data;
        }
      }

      const tablesByOrder = tablesData.reduce((acc, table) => {
        if (!acc[table.order_id]) {
          acc[table.order_id] = [];
        }
        acc[table.order_id].push({
          id: table.id,
          size: table.size,
          colour: table.colour,
          topColour: table.top_colour || table.colour,
          frameColour: table.frame_colour || table.colour,
          quantity: table.quantity,
          price: table.price,
          legSize: table.leg_size || undefined,
          legShape: table.leg_shape || undefined,
          legHeight: table.leg_height || undefined,
          wireHoles: table.wire_holes || undefined,
          wireHolesComment: table.wire_holes_comment || undefined,
          frontPanelSize: table.front_panel_size || undefined,
          frontPanelLength: table.front_panel_length || undefined,
        });
        return acc;
      }, {} as Record<string, any[]>);

      const formattedOrders = ordersData.map((order: any) => ({
        id: order.id,
        customerName: order.customer_name,
        address: order.address,
        contactNumber: order.contact_number,
        whatsappNumber: order.whatsapp_number || undefined,
        tables: tablesByOrder[order.id] || [],
        note: order.note || undefined,
        status: order.status as OrderStatus,
        createdAt: new Date(order.created_at),
        completedAt: order.completed_at ? new Date(order.completed_at) : undefined,
        assignedTo: order.delivery_person_id,
        createdBy: order.created_by,
        totalPrice: order.price,
        deliveryFee: order.delivery_fee || 0,
        additionalCharges: order.additional_charges || 0,
        salesPersonName: order.sales_person_name,
        deliveryDate: order.delivery_date || undefined,
        orderFormNumber: order.order_form_number || undefined
      }));

      if (isStale()) return;

      if (reset) {
        setCompletedOrders(formattedOrders);
        setCompletedOrdersOffset(COMPLETED_ORDERS_PAGE_SIZE);
      } else {
        setCompletedOrders(prev => [...prev, ...formattedOrders]);
        setCompletedOrdersOffset(prev => prev + COMPLETED_ORDERS_PAGE_SIZE);
      }
    } catch (error) {
      console.error('Error fetching completed orders:', error);
    }
  };

  const loadMoreCompletedOrders = async () => {
    if (loadingMoreCompleted || !hasMoreCompleted) return;
    
    setLoadingMoreCompleted(true);
    await fetchCompletedOrders(false);
    setLoadingMoreCompleted(false);
  };

  const fetchOrders = async () => {
    if (!user) {
      console.log("No user is authenticated, skipping order fetch");
      return;
    }
  
    const request = ++ordersRequest.current;
    const isStale = () => request !== ordersRequest.current;

    try {
      let query = supabase.from('orders').select('*').order('created_at', { ascending: false });
  
      if (userRole === 'customer') {
        query = query.eq('created_by', user.id);
      } else if (userRole === 'delivery') {
        query = query.eq('status', 'assigned');
      } else if (!canViewAllOrders) {
        query = query.eq('created_by', user.id);
      }
  
      const { data: ordersData, error: ordersError } = await query;
      if (isStale()) return;

      if (ordersError) {
        console.error('Error fetching orders:', ordersError);
        toast.error(`Failed to fetch orders: ${ordersError.message}`);
        return;
      }
  
    if (!ordersData || ordersData.length === 0) {
      console.log("No orders returned from query");
      setOrders([]);
      return;
    }

    // Filter out any invalid order IDs
    const orderIds = ordersData
      .map(order => order.id)
      .filter(id => id != null);

    // Only fetch tables if we have valid order IDs
    let tablesData = [];
    if (orderIds.length > 0) {
      const { data, error: tablesError } = await fetchOrderTablesByOrderIds(orderIds);

      if (tablesError) {
        console.error('Error fetching order tables:', tablesError);
        toast.error(`Failed to fetch order tables: ${tablesError.message}`);
      } else {
        tablesData = data || [];
      }
    }
  
  
      const tablesByOrder = (tablesData || []).reduce((acc, table) => {
        if (!acc[table.order_id]) {
          acc[table.order_id] = [];
        }
        acc[table.order_id].push({
          id: table.id,
          size: table.size,
          colour: table.colour,
          topColour: table.top_colour || table.colour,
          frameColour: table.frame_colour || table.colour,
          quantity: table.quantity,
          price: table.price,
          // Customization fields
          legSize: (table as any).leg_size || undefined,
          legShape: (table as any).leg_shape || undefined,
          legHeight: (table as any).leg_height || undefined,
          wireHoles: (table as any).wire_holes || undefined,
          wireHolesComment: (table as any).wire_holes_comment || undefined,
          frontPanelSize: (table as any).front_panel_size || undefined,
          frontPanelLength: (table as any).front_panel_length || undefined,
        });
        return acc;
      }, {} as Record<string, TableItem[]>);
  
      const ordersWithTablesAndDates = ordersData.map((order: any) => ({
        ...order,
        id: order.id,
        customerName: order.customer_name,
        address: order.address,
        contactNumber: order.contact_number,
        whatsappNumber: order.whatsapp_number || undefined,
        tables: tablesByOrder[order.id] || [],
        note: order.note || undefined,
        status: order.status as OrderStatus,
        createdAt: new Date(order.created_at),
        completedAt: order.completed_at ? new Date(order.completed_at) : undefined,
        assignedTo: order.delivery_person_id,
        createdBy: order.created_by,
        totalPrice: order.price,
        deliveryFee: order.delivery_fee || 0,
        additionalCharges: order.additional_charges || 0,
        salesPersonName: order.sales_person_name,
        deliveryDate: order.delivery_date || undefined,
        orderFormNumber: order.order_form_number || undefined
      }));

      // Sort orders by creation date (latest first)
      const sortedOrders = ordersWithTablesAndDates.sort((a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      if (isStale()) return;
      setOrders(sortedOrders);
    } catch (error) {
      console.error('Error fetching orders:', error);
      toast.error('An unexpected error occurred while fetching orders');
    }
  };

  const addOrder = async (orderData: Omit<Order, 'id' | 'status' | 'createdAt'>): Promise<string | null> => {
    try {
      const calculatedBasePrice = orderData.tables.reduce((sum, table) => 
        sum + (table.price * table.quantity), 0);
      const customizationCosts = orderData.tables.reduce((sum, table) => {
        return sum + calculateTableAdditionalCosts(table.legSize, table.frontPanelSize, table.frontPanelLength, table.legShape) * table.quantity;
      }, 0);
      
      const finalTotalPrice = calculatedBasePrice + customizationCosts + (orderData.deliveryFee || 0) + (orderData.additionalCharges || 0);

      // Get current user's name for sales_person_name
      const { data: profileData } = await supabase
        .from('profiles')
        .select('name')
        .eq('id', user?.id)
        .single();

      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          customer_name: orderData.customerName,
          customer_district: (orderData as any).customerDistrict || null,
          address: orderData.address,
          contact_number: orderData.contactNumber,
          whatsapp_number: (orderData as any).whatsappNumber || null,
          note: orderData.note || null,
          created_by: user?.id || null,
          price: finalTotalPrice,
          status: 'pending',
          colour: orderData.tables[0].colour,
          table_size: orderData.tables[0].size,
          quantity: orderData.tables.reduce((sum, table) => sum + table.quantity, 0),
          delivery_fee: orderData.deliveryFee || 0,
          additional_charges: orderData.additionalCharges || 0,
          sales_person_name: profileData?.name || null,
          delivery_date: (orderData as any).deliveryDate || null,
          delivery_type: (orderData as any).deliveryType || null,
          odoo_sync_status: null
        })
        .select('id, order_form_number')
        .single();


      if (orderError) {
        console.error('Error creating order:', orderError);
        toast.error('Failed to create order: ' + orderError.message);
        return null;
      }
      
      if (orderData.tables && orderData.tables.length > 0) {
        const tablesData = orderData.tables.map(table => ({
          order_id: order.id,
          size: table.size,
          colour: table.colour,
          top_colour: table.topColour,
          frame_colour: table.frameColour,
          quantity: table.quantity,
          price: table.price,
          leg_size: table.legSize ?? null,
          leg_shape: table.legShape ?? null,
          leg_height: table.legHeight ?? null,
          wire_holes: table.wireHoles ?? null,
          wire_holes_comment: table.wireHolesComment ?? null,
          front_panel_size: table.frontPanelSize ?? null,
          front_panel_length: table.frontPanelLength ?? null,
          l_shape_orientation: table.lShapeOrientation ?? null,
        }));
        
        const { error: tablesError } = await supabase
          .from('order_tables')
          .insert(tablesData);
        
        if (tablesError) {
          console.error('Error creating order tables:', tablesError);
          toast.error('Failed to create order tables: ' + tablesError.message);
          return null;
      }

      // Step 3: Mark order as pending for Odoo sync
      const { error: syncError } = await supabase
        .from('orders')
        .update({ odoo_sync_status: 'pending' })
        .eq('id', order.id);

      if (syncError) {
        console.error('Error updating odoo_sync_status:', syncError);
      }
      }

      fetchOrders();
      toast.success('Order created successfully!');
      return order.order_form_number;
      } catch (error: any) {
    console.error('Error adding order:', error?.message || error);
    toast.error(`Unexpected error: ${error?.message || 'Check console for details'}`);
    return null;
      }

  };

  const assignOrder = async (orderId: string, assignedTo: string) => {
    try {
      console.log(`Assigning order ${orderId} to ${assignedTo}`);
      
      const { error } = await supabase
        .from('orders')
        .update({
          status: 'assigned',
          delivery_person_id: assignedTo,
          delivery_status: 'assigned'
        })
        .eq('id', orderId);

      if (error) {
        console.error('Error assigning order:', error);
        toast.error('Failed to assign order: ' + error.message);
        return;
      }

      console.log(`Order ${orderId} assigned successfully`);

      setOrders(prev => 
        prev.map(order => 
          order.id === orderId 
            ? { ...order, status: 'assigned' as OrderStatus, assignedTo } 
            : order
        )
      );
      
      toast.success('Order assigned successfully');
    } catch (error) {
      console.error('Error assigning order:', error);
      toast.error('An unexpected error occurred');
    }
  };

  const completeOrder = async (orderId: string) => {
    try {
      console.log(`Completing order ${orderId}`);
      
      const now = new Date();
      
      const { error } = await supabase
        .from('orders')
        .update({
          status: 'completed',
          completed_at: now.toISOString(),
          delivery_status: 'completed'
        })
        .eq('id', orderId);

      if (error) {
        console.error('Error completing order:', error);
        toast.error('Failed to complete order: ' + error.message);
        return;
      }

      console.log(`Order ${orderId} completed successfully`);

      setOrders(prev => 
        prev.map(order => 
          order.id === orderId 
            ? { ...order, status: 'completed' as OrderStatus, completedAt: now } 
            : order
        )
      );
      
      toast.success('Order completed successfully');
    } catch (error) {
      console.error('Error completing order:', error);
      toast.error('An unexpected error occurred');
    }
  };

  const editOrder = async (orderId: string, orderData: Omit<Order, 'id' | 'status' | 'createdAt' | 'assignedTo' | 'completedAt'>): Promise<boolean> => {
    try {

      const calculatedBasePrice = orderData.tables.reduce((sum, table) => 
        sum + (table.price * table.quantity), 0);
      const customizationCosts = orderData.tables.reduce((sum, table) => {
        return sum + calculateTableAdditionalCosts(table.legSize, table.frontPanelSize, table.frontPanelLength, table.legShape) * table.quantity;
      }, 0);
      
      const finalTotalPrice = calculatedBasePrice + customizationCosts + (orderData.deliveryFee || 0) + (orderData.additionalCharges || 0);

      // Update the order
      const { data: updatedOrder, error: orderError } = await supabase
        .from('orders')
        .update({
          customer_name: orderData.customerName,
          address: orderData.address,
          contact_number: orderData.contactNumber,
          note: orderData.note || null,
          price: finalTotalPrice,
          colour: orderData.tables[0].colour,
          table_size: orderData.tables[0].size,
          quantity: orderData.tables.reduce((sum, table) => sum + table.quantity, 0),
          delivery_fee: orderData.deliveryFee || 0,
          additional_charges: orderData.additionalCharges || 0,
          delivery_date: (orderData as any).deliveryDate || null,
        })
        .eq('id', orderId)
        .select('id');

      if (orderError) {
        console.error('Error updating order:', orderError);
        toast.error('Failed to update order: ' + orderError.message);
        return false;
      }

      // RLS-blocked updates return no error and no rows. Stop here so the
      // item rows below are not deleted for an order we could not update.
      if (!updatedOrder || updatedOrder.length === 0) {
        toast.error('Order was not updated. It may no longer be pending, or you may not have permission to edit it.');
        return false;
      }

      // Delete existing order tables
      const { error: deleteTablesError } = await supabase
        .from('order_tables')
        .delete()
        .eq('order_id', orderId);

      if (deleteTablesError) {
        console.error('Error deleting existing order tables:', deleteTablesError);
        toast.error('Failed to update order tables: ' + deleteTablesError.message);
        return false;
      }
      
      // Insert new order tables
      if (orderData.tables && orderData.tables.length > 0) {
        const tablesData = orderData.tables.map(table => ({
          order_id: orderId,
          size: table.size,
          colour: table.colour,
          top_colour: table.topColour,
          frame_colour: table.frameColour,
          quantity: table.quantity,
          price: table.price,
          leg_size: table.legSize ?? null,
          leg_shape: table.legShape ?? null,
          leg_height: table.legHeight ?? null,
          wire_holes: table.wireHoles ?? null,
          wire_holes_comment: table.wireHolesComment ?? null,
          front_panel_size: table.frontPanelSize ?? null,
          front_panel_length: table.frontPanelLength ?? null,
          l_shape_orientation: table.lShapeOrientation ?? null,
        }));
        
        const { error: tablesError } = await supabase
          .from('order_tables')
          .insert(tablesData);
        
        if (tablesError) {
          console.error('Error updating order tables:', tablesError);
          toast.error('Failed to update order tables: ' + tablesError.message);
          return false;
        }
      }

      // Mark order for Odoo update sync
      const { error: syncError } = await supabase
        .from('orders')
        .update({ odoo_sync_status: 'pending_update' })
        .eq('id', orderId);

      if (syncError) {
        console.error('Error updating odoo_sync_status:', syncError);
      }

      fetchOrders();
      toast.success('Order updated successfully!');
      return true;
    } catch (error) {
      console.error('Error editing order:', error);
      toast.error('An unexpected error occurred');
      return false;
    }
  };

  const deleteOrder = async (orderId: string): Promise<boolean> => {
    try {
      // order_tables and transport rows are removed by ON DELETE CASCADE.
      // Deleting the order on its own means the items are never removed
      // while the order itself survives (e.g. when RLS blocks the delete).
      // RLS-blocked deletes return no error, so ask for the deleted rows back
      // and treat an empty result as a failure.
      const { data, error } = await supabase
        .from('orders')
        .delete()
        .eq('id', orderId)
        .select('id');

      if (error) {
        console.error('Error deleting order:', error);
        toast.error('Failed to delete order: ' + error.message);
        return false;
      }

      if (!data || data.length === 0) {
        toast.error('Order was not deleted. You may not have permission to delete orders.');
        return false;
      }

      setOrders(prev => prev.filter(order => order.id !== orderId));
      setCompletedOrders(prev => prev.filter(order => order.id !== orderId));

      toast.success('Order deleted successfully');
      return true;
    } catch (error) {
      console.error('Error deleting order:', error);
      toast.error('An unexpected error occurred');
      return false;
    }
  };

  const getFilteredOrders = (status?: OrderStatus, salesPersonName?: string) => {
    let filteredOrders = status ? orders.filter(order => order.status === status) : orders;
    
    if (salesPersonName && salesPersonName !== 'all') {
      filteredOrders = filteredOrders.filter(order => order.salesPersonName === salesPersonName);
    }
    
    // Sort by creation date (latest first)
    return filteredOrders.sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  };

  const getAssignedOrders = () => {
    const assignedOrders = orders.filter(order => order.status === 'assigned');
    // Sort by creation date (latest first)
    return assignedOrders.sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  };

  const getSalesPersons = () => {
    const salesPersons = orders
      .map(order => order.salesPersonName)
      .filter((name): name is string => name !== null && name !== undefined && name !== '')
      .filter((name, index, array) => array.indexOf(name) === index);
    
    return salesPersons.sort();
  };

  const getDeliveryPersonName = (userId: string) => {
    console.log("Getting delivery person name for:", userId);
    console.log("Available delivery people:", deliveryPeople);
    
    const person = deliveryPeople.find(person => person.id === userId);
    console.log("Found delivery person:", person);
    
    if (!person) return "Unknown Delivery Person";
    
    return person.name || "Unnamed Delivery Person";
  };

  return (
    <AppContext.Provider 
      value={{ 
        orders,
        completedOrders,
        hasMoreCompleted,
        loadingMoreCompleted,
        addOrder,
        editOrder,
        assignOrder,
        completeOrder,
        deleteOrder,
        getFilteredOrders,
        getAssignedOrders,
        getDeliveryPersonName,
        getSalesPersons,
        loadMoreCompletedOrders,
        refreshAll: async () => {
          await Promise.all([fetchOrders(), fetchCompletedOrders(true), fetchDeliveryPeople()]);
        }
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  
  return { ...context, userRole: useAuth().userRole };
};
