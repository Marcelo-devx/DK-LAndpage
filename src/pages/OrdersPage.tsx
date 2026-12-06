import { useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getSessionOrUser } from '@/lib/auth';
import { useNavigate, Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Loader2, Package, ChevronRight, CreditCard, MessageSquare, Clock, CheckCircle2, Truck, AlertCircle, Calendar, Heart, MapPin, Bike } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ReviewModal from '@/components/ReviewModal';
import { cn } from '@/lib/utils';
import OrderTimer from '@/components/OrderTimer';
import { formatVariantResistance } from '@/lib/variant-resistance';

interface OrderItem {
  item_id: number;
  item_type: 'product' | 'promotion';
  name_at_purchase: string;
  quantity: number;
  price_at_purchase: number;
  variant_id?: string | null;
  variant_label?: string;
}

interface Order {
  id: number;
  created_at: string;
  total_price: number;
  shipping_cost: number;
  donation_amount: number;
  status: string;
  delivery_status: string;
  payment_method: string | null;
  order_items: OrderItem[];
  reviewed_products: number[];
  shipping_address: any;
  recipient_note: string | null;
}

const getStatusBadge = (status: string) => {
  const s = status.toLowerCase();
  
  if (s.includes('preparação')) return { label: 'Em Preparação', color: 'text-amber-600 bg-amber-100 border-amber-200' };
  if (s.includes('finalizada') || s.includes('pago') || s.includes('aprovado')) return { label: 'Finalizada', color: 'text-emerald-600 bg-emerald-100 border-emerald-200' };
  if (s.includes('trânsito') || s.includes('enviado') || s.includes('despachado')) return { label: 'Em Trânsito', color: 'text-sky-600 bg-sky-100 border-sky-200' };
  if (s.includes('aguardando') || s.includes('pendente')) return { label: 'Aguardando Pagamento', color: 'text-orange-600 bg-orange-100 border-orange-200' };
  if (s.includes('cancelado')) return { label: 'Cancelado', color: 'text-rose-600 bg-rose-100 border-rose-200' };
  
  return { label: status, color: 'text-slate-600 bg-slate-100 border-slate-200' };
};

const getDeliveryBadge = (status: string) => {
  const s = status.toLowerCase();
  if (s.includes('aguardando') || s.includes('pendente')) return { label: 'Aguardando', color: 'text-slate-500 bg-slate-100 border-slate-200' };
  if (s.includes('enviado') || s.includes('caminho') || s.includes('despachado')) return { label: 'Enviado', color: 'text-sky-600 bg-sky-100 border-sky-200' };
  if (s.includes('entregue')) return { label: 'Entregue', color: 'text-emerald-600 bg-emerald-100 border-emerald-200' };
  return { label: status, color: 'text-slate-500 bg-slate-100 border-slate-200' };
};

const OrdersPage = () => {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewingItem, setReviewingItem] = useState<{ productId: number; orderId: number; productName: string } | null>(null);
  const expiredOrdersRef = useRef(new Set<number>());
  const expirationRefreshRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  
  // Filtros
  const [dateFilter, setDateFilter] = useState('all');
  const [financialStatusFilter, setFinancialStatusFilter] = useState('all');
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState('all');

  // REMOVIDO: A verificação de MP params agora é feita no App.tsx
  // O OrdersPage sempre buscará os pedidos normalmente

  // Função de filtragem de pedidos
  const getFilteredOrders = useCallback(() => {
    return orders.filter(order => {
      // Filtro de status financeiro
      if (financialStatusFilter !== 'all') {
        const status = order.status.toLowerCase();
        const matches = {
          'pendente': status.includes('aguardando') || status.includes('pendente'),
          'pago': status.includes('pago') || status.includes('aprovado') || status.includes('finalizada'),
          'em-preparacao': status.includes('preparação'),
          'cancelado': status.includes('cancelado'),
          'transito': status.includes('trânsito') || status.includes('enviado') || status.includes('despachado')
        };
        if (!matches[financialStatusFilter as keyof typeof matches]) return false;
      }

      // Filtro de status de entrega
      if (deliveryStatusFilter !== 'all') {
        const delivery = (order.delivery_status || '').toLowerCase();
        const matches = {
          'aguardando': delivery.includes('aguardando') || delivery.includes('pendente'),
          'enviado': delivery.includes('enviado') || delivery.includes('caminho') || delivery.includes('despachado'),
          'entregue': delivery.includes('entregue')
        };
        if (!matches[deliveryStatusFilter as keyof typeof matches]) return false;
      }

      // Filtro de data (atualmente apenas "todos" implementado)
      // Futuramente pode-se adicionar filtros por período específico

      return true;
    });
  }, [orders, financialStatusFilter, deliveryStatusFilter]);

  const filteredOrders = getFilteredOrders();

  const fetchOrders = useCallback(async (isBackground = false) => {
    // Timeout de 3s para evitar loading infinito ao voltar de outra aba
    const timeoutId = setTimeout(() => {
      if (!isBackground) setLoading(false);
    }, 3000);

    try {
      const { session, user } = await getSessionOrUser();
      
      if (!session && !user) {
        clearTimeout(timeoutId);
        navigate('/login');
        if (!isBackground) setLoading(false);
        return;
      }

      // Se tem user mas não session, usa o user.id
      const userId = session?.user.id || user?.id;
      if (!userId) {
        clearTimeout(timeoutId);
        navigate('/login');
        if (!isBackground) setLoading(false);
        return;
      }

      const { data: ordersData, error: ordersError } = await supabase
        .from('orders')
        .select('id, created_at, total_price, shipping_cost, donation_amount, status, delivery_status, payment_method, shipping_address, recipient_note')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (ordersError) { console.error(ordersError); clearTimeout(timeoutId); if (!isBackground) setLoading(false); return; }
      if (!ordersData || ordersData.length === 0) { setOrders([]); clearTimeout(timeoutId); if (!isBackground) setLoading(false); return; }

      const orderIds = ordersData.map(o => o.id);
      const { data: itemsData } = await supabase.from('order_items').select('order_id, item_id, item_type, name_at_purchase, quantity, price_at_purchase, variant_id').in('order_id', orderIds);
      const { data: reviewsData } = await supabase.from('reviews').select('product_id, order_id').eq('user_id', userId).in('order_id', orderIds);

      // Fetch variant details for items that have a variant_id
      const variantIds = (itemsData || [])
        .map(item => item.variant_id)
        .filter((id): id is string => !!id);

      let variantMap: Record<string, string> = {};
      if (variantIds.length > 0) {
        const { data: variantsData } = await supabase
          .from('product_variants')
          .select('id, color, ohms, size, flavor_id')
          .in('id', variantIds);

        const flavorIds = (variantsData || [])
          .map(v => v.flavor_id)
          .filter((id): id is number => !!id);

        let flavorMap: Record<number, string> = {};
        if (flavorIds.length > 0) {
          const { data: flavorsData } = await supabase
            .from('flavors')
            .select('id, name')
            .in('id', flavorIds);
          (flavorsData || []).forEach(f => { flavorMap[f.id] = f.name; });
        }

        (variantsData || []).forEach(v => {
          const parts: string[] = [];
          if (v.flavor_id && flavorMap[v.flavor_id]) parts.push(flavorMap[v.flavor_id]);
          if (v.color) parts.push(v.color);
          if (v.size) parts.push(v.size);
          if (v.ohms) parts.push(formatVariantResistance(v.ohms));
          if (parts.length > 0) variantMap[v.id] = parts.join(' | ');
        });
      }

      const reviewedItems = reviewsData ? reviewsData.map(r => `${r.order_id}-${r.product_id}`) : [];
      const ordersWithDetails = ordersData.map(order => ({
        ...order,
        order_items: (itemsData || [])
          .filter(item => item.order_id === order.id)
          .map(item => ({
            ...item,
            variant_label: item.variant_id ? variantMap[item.variant_id] : undefined,
          })),
        reviewed_products: reviewedItems.filter(r => r.startsWith(`${order.id}-`)).map(r => parseInt(r.split('-')[1])),
      }));

      setOrders(ordersWithDetails as Order[]);
    } catch (e: any) {
      console.error('[OrdersPage] fetchOrders error:', e);
      // Se for erro de auth, redireciona para login
      if (e?.message?.includes('auth') || e?.code?.startsWith('auth')) {
        navigate('/login');
      }
    } finally {
      clearTimeout(timeoutId);
      if (!isBackground) setLoading(false);
    }
  }, [navigate]);

  const handleOrderExpiration = useCallback((orderId: number) => {
    if (expiredOrdersRef.current.has(orderId)) return;
    expiredOrdersRef.current.add(orderId);
    if (expirationRefreshRef.current !== null) return;
    // Agrupa expirações próximas em uma única atualização da lista.
    expirationRefreshRef.current = setTimeout(() => {
      expirationRefreshRef.current = null;
      void fetchOrders(true);
    }, 250);
  }, [fetchOrders]);

  useEffect(() => () => {
    if (expirationRefreshRef.current !== null) clearTimeout(expirationRefreshRef.current);
  }, []);

  useEffect(() => {
    setLoading(true);
    fetchOrders();
  }, [fetchOrders]);

  if (loading) return <div className="flex justify-center items-center h-screen"><Loader2 className="h-8 w-8 animate-spin text-sky-400" /></div>;

  return (
    <div className="container mx-auto px-4 md:px-6 py-4 md:py-10 text-charcoal-gray">
      <header className="mb-8 md:mb-12 max-w-5xl mx-auto">
        <h1 className="text-4xl font-extrabold tracking-tight uppercase text-charcoal-gray">Minhas Compras.</h1>
        <p className="text-stone-600 font-semibold mt-2">Acompanhe seus pedidos e histórico de exclusividade.</p>
      </header>

      {/* Filtros */}
      {orders.length > 0 && (
        <div className="max-w-5xl mx-auto mb-8">
          <div className="bg-white border border-stone-200 rounded-2xl p-4 md:p-6 shadow-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Filtro de Período */}
              <div className="space-y-2">
                <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-widest">Período</label>
                <Select value={dateFilter} onValueChange={setDateFilter}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue placeholder="Selecione o período" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos os pedidos</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Filtro de Status Financeiro */}
              <div className="space-y-2">
                <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-widest">Status Financeiro</label>
                <Select value={financialStatusFilter} onValueChange={setFinancialStatusFilter}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue placeholder="Selecione o status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="pendente">Aguardando Pagamento</SelectItem>
                    <SelectItem value="pago">Pago / Finalizada</SelectItem>
                    <SelectItem value="em-preparacao">Em Preparação</SelectItem>
                    <SelectItem value="transito">Em Trânsito</SelectItem>
                    <SelectItem value="cancelado">Cancelado</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Filtro de Status de Entrega */}
              <div className="space-y-2">
                <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-widest">Status de Entrega</label>
                <Select value={deliveryStatusFilter} onValueChange={setDeliveryStatusFilter}>
                  <SelectTrigger className="h-11 rounded-xl">
                    <SelectValue placeholder="Selecione o status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Todos</SelectItem>
                    <SelectItem value="aguardando">Aguardando</SelectItem>
                    <SelectItem value="enviado">Enviado</SelectItem>
                    <SelectItem value="entregue">Entregue</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-5xl mx-auto">
        {filteredOrders.length === 0 ? (
          <div className="text-center py-24 bg-white rounded-[2.5rem] border border-stone-200 shadow-sm">
            <Package className="mx-auto h-20 w-20 text-stone-300 mb-6" />
            <h3 className="text-2xl font-bold tracking-tight uppercase text-charcoal-gray">Nenhum pedido encontrado.</h3>
            <p className="text-stone-500 mt-2 mb-10">Sua jornada premium começa aqui.</p>
            <Button asChild className="bg-sky-500 hover:bg-sky-400 text-white font-bold uppercase tracking-widest px-10 h-14 rounded-xl shadow-lg">
              <Link to="/produtos">Explorar Loja</Link>
            </Button>
          </div>
        ) : (
          <Accordion type="single" collapsible className="w-full space-y-6">
            {filteredOrders.map((order) => {
              const financialStatus = getStatusBadge(order.status);
              const deliveryStatus = getDeliveryBadge(order.delivery_status || 'Aguardando');
              const isPending = order.status === 'Aguardando Pagamento' || order.status === 'Em Preparação';
              const isCancelled = order.status === 'Cancelado';
              const isPix = order.payment_method?.toLowerCase().includes('pix');
              
              // Treat orders.total_price as the authoritative TOTAL (includes shipping & donation)
              const finalTotal = Number(order.total_price);
              const subtotalOnly = Math.max(0, finalTotal - Number(order.shipping_cost || 0) - Number(order.donation_amount || 0));

              return (
                <AccordionItem value={`order-${order.id}`} key={order.id} className="bg-white border border-stone-200 rounded-[1.5rem] overflow-hidden transition-all duration-300 hover:border-sky-500/40 shadow-md">
                  <AccordionTrigger className="p-6 hover:no-underline data-[state=open]:bg-stone-50">
                    <div className="grid grid-cols-2 md:grid-cols-6 items-center w-full gap-6 text-left">
                      <div>
                        <p className="text-[10px] text-stone-400 font-extrabold uppercase tracking-widest mb-1">Pedido</p>
                        <p className="text-xl font-bold text-charcoal-gray tracking-tight">#{order.id}</p>
                        <div className="flex items-center text-[11px] text-stone-500 mt-1 font-semibold">
                          <Calendar className="h-3 w-3 mr-1 text-sky-500" />
                          {new Date(order.created_at).toLocaleDateString('pt-BR')}
                        </div>
                      </div>

                      <div>
                        <p className="text-[10px] text-stone-400 font-extrabold uppercase tracking-widest mb-1">Total</p>
                        <p className="text-xl font-bold text-sky-600 tracking-tight">R$ {finalTotal.toFixed(2).replace('.', ',')}</p>
                      </div>

                      <div className="hidden md:block">
                        <p className="text-[10px] text-stone-400 font-extrabold uppercase tracking-widest mb-1">Método</p>
                        <p className="text-xs font-bold text-stone-600 uppercase tracking-wide">
                          {order.payment_method === 'PIX via WhatsApp' ? 'Pix' : order.payment_method || 'Pix'}
                        </p>
                      </div>

                      <div>
                        <p className="text-[10px] text-stone-400 font-extrabold uppercase tracking-widest mb-2">Logística</p>
                        <Badge className={cn("px-3 py-1 text-[10px] font-bold border uppercase tracking-wider", deliveryStatus.color)}>
                          {deliveryStatus.label}
                        </Badge>
                      </div>

                      <div className="md:col-span-2">
                        <p className="text-[10px] text-stone-400 font-extrabold uppercase tracking-widest mb-2">Status Financeiro</p>
                        <Badge className={cn("px-4 py-1.5 text-xs font-bold border uppercase tracking-wider", financialStatus.color)}>
                          {financialStatus.label}
                        </Badge>
                      </div>
                    </div>
                  </AccordionTrigger>
                  
                  <AccordionContent className="p-8 border-t border-stone-200 bg-stone-50">
                    <div className="grid md:grid-cols-2 gap-12">
                      <div className="space-y-6">
                        <h4 className="text-[10px] font-extrabold text-stone-400 uppercase tracking-widest">Itens Selecionados</h4>
                        <div className="space-y-4">
                          {order.order_items.map(item => (
                            <div key={`${order.id}-${item.item_id}-${item.item_type}`} className="flex justify-between items-center bg-white p-4 rounded-2xl border border-stone-200 transition-colors">
                              <div>
                                <p className="text-charcoal-gray font-bold text-sm tracking-tight">{item.name_at_purchase}</p>
                                {item.variant_label && (
                                  <p className="text-xs text-sky-600 font-semibold mt-0.5">{item.variant_label}</p>
                                )}
                                <p className="text-xs text-stone-500 mt-1 font-semibold">{item.quantity}x R$ {Number(item.price_at_purchase ?? 0).toFixed(2).replace('.', ',')}</p>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Endereço de Entrega */}
                        {order.shipping_address && (
                          <div className="flex items-start gap-3 bg-sky-50 border border-sky-100 p-4 rounded-2xl">
                            <MapPin className="h-5 w-5 text-sky-600 shrink-0 mt-0.5" />
                            <div className="flex-1">
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <p className="text-[10px] font-black uppercase text-sky-600 tracking-widest">Endereço de Entrega</p>
                                <Badge className="px-2.5 py-0.5 text-[10px] font-bold border uppercase tracking-wider text-emerald-600 bg-emerald-100 border-emerald-200 flex items-center gap-1 shrink-0">
                                  <Bike className="h-3 w-3" /> Motoboy
                                </Badge>
                              </div>
                              <p className="text-sm font-bold text-charcoal-gray">
                                {order.shipping_address.street}, {order.shipping_address.number}
                              </p>
                              {order.shipping_address.complement && (
                                <p className="text-xs text-stone-600 mt-0.5">
                                  {order.shipping_address.complement}
                                </p>
                              )}
                              <p className="text-xs text-stone-600 mt-1">
                                {order.shipping_address.neighborhood} — {order.shipping_address.city} - {order.shipping_address.state}
                              </p>
                              <p className="text-xs text-stone-500 font-semibold mt-0.5">
                                CEP: {order.shipping_address.cep}
                              </p>
                              {order.recipient_note && (
                                <p className="text-xs text-sky-700 font-bold mt-2 pt-2 border-t border-sky-200">
                                  👤 {order.recipient_note}
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>


                      <div className="space-y-8">
                        <div>
                          <h4 className="text-[10px] font-extrabold text-stone-400 uppercase tracking-widest mb-4">Detalhamento</h4>
                          <div className="bg-white p-6 rounded-2xl border border-stone-200 space-y-3">
                            <div className="flex justify-between text-sm text-stone-600 font-medium"><span>Subtotal</span><span>R$ {subtotalOnly.toFixed(2).replace('.', ',')}</span></div>
                            <div className="flex justify-between text-sm text-stone-600 font-medium"><span>Frete Especial</span><span className="text-emerald-600">{Number(order.shipping_cost) > 0 ? `R$ ${Number(order.shipping_cost).toFixed(2).replace('.', ',')}` : 'Grátis'}</span></div>
                            {Number(order.donation_amount) > 0 && (
                                <div className="flex justify-between text-sm text-rose-500 font-bold">
                                    <div className="flex items-center gap-1.5">
                                        <Heart className="h-3.5 w-3.5 fill-current" />
                                        <span>Doação Solidária</span>
                                    </div>
                                    <span>+ R$ {Number(order.donation_amount).toFixed(2).replace('.', ',')}</span>
                                </div>
                            )}
                            <div className="flex justify-between text-xl font-bold pt-4 border-t border-stone-100 mt-2 text-charcoal-gray"><span>Total</span><span className="text-sky-600">R$ {finalTotal.toFixed(2).replace('.', ',')}</span></div>
                          </div>
                        </div>

                        {isPending && (
                          <div className="space-y-4">
                            {!isPix && (
                              <OrderTimer
                                createdAt={order.created_at}
                                onExpire={() => handleOrderExpiration(order.id)}
                                className="bg-sky-50 border-sky-200"
                              />
                            )}
                            
                            <h4 className="text-[10px] font-extrabold text-stone-400 uppercase tracking-widest">Ação Requerida</h4>
                            <div className="grid grid-cols-1 gap-3">
                              {!isPix ? (
                                <div className="space-y-2">
                                  <Button disabled className="w-full bg-stone-100 text-slate-500 font-bold uppercase tracking-widest h-14 rounded-xl">
                                    <CreditCard className="mr-2 h-5 w-5" /> Cartão em manutenção
                                  </Button>
                                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                                    Novos pagamentos com cartão estão temporariamente indisponíveis. Entre em contato pelo WhatsApp para orientação sobre este pedido.
                                  </p>
                                </div>
                              ) : (
                                <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-xl flex items-start gap-3">
                                    <MessageSquare className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-sm font-bold text-emerald-800">Aguardando Contato</p>
                                        <p className="text-xs text-emerald-700 mt-1">
                                            Nosso sistema está processando seu pedido PIX. Você receberá uma mensagem no WhatsApp em breve.
                                        </p>
                                    </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        )}
      </div>
    </div>
  );
};

export default OrdersPage;