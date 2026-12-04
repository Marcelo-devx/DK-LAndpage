import { useEffect, useState, useCallback, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { supabase } from '@/integrations/supabase/client';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { showError, showLoading, dismissToast, showSuccess } from '@/utils/toast';
import { toast } from 'sonner';
import { Loader2, Search, CreditCard, MessageSquare, MapPin, Gift, X, AlertTriangle, CheckCircle2, Sparkles, ChevronRight, ChevronLeft, Lock, Truck, Star, Package, Headphones, Calendar, Repeat2, ShoppingBag, Zap, Crown, type LucideIcon } from 'lucide-react';
import { getLocalCart, ItemType, clearLocalCart } from '@/utils/localCart';
import { maskCep, maskPhone, maskCpfCnpj } from '@/utils/masks';
import CouponsModal from '@/components/CouponsModal';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';
import { formatVariantResistance } from '@/lib/variant-resistance';
import { differenceInDays, endOfWeek, isSameWeek } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import ProductImage from '@/components/ProductImage';
import MercadoPagoCardForm from '@/components/MercadoPagoCardForm';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMercadoPagoConfig } from '@/hooks/use-mercadopago-config';
import { useAuth } from '@/context/AuthContext';
import FreeShippingBanner from '@/components/FreeShippingBanner';
import { DeliveryAddressModal, type DeliveryAddress } from '@/components/DeliveryAddressModal';

// ─── Contato de suporte (mesmo do botão flutuante do WhatsApp) ───────────────
const SUPPORT_WHATSAPP_NUMBER = '595985981046';
const SUPPORT_UPDATE_MESSAGE = 'Olá! Gostaria de atualizar meus dados cadastrais (nome, e-mail, telefone ou CPF/CNPJ). 📋';
const SUPPORT_WHATSAPP_URL = `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}?text=${encodeURIComponent(SUPPORT_UPDATE_MESSAGE)}`;

interface DisplayItem {
  id: number;
  itemId: number;
  itemType: ItemType;
  quantity: number;
  name: string;
  price: number;
  pixPrice: number | null;
  image_url: string;
  variant_label?: string;
}

interface Coupon {
  user_coupon_id: number;
  name: string;
  discount_value: number;
  discount_type: string;
  minimum_order_value: number;
  expires_at: string;
}

const checkoutSchema = z.object({
  email: z.string().trim().min(1, "Informe seu e-mail para continuarmos.").email("Digite um e-mail válido para receber seu pedido."),
  first_name: z.string().trim().min(1, "Informe seu nome.").min(2, "Digite seu nome completo."),
  last_name: z.string().trim().min(1, "Informe seu sobrenome.").min(2, "Digite seu nome completo."),
  phone: z.string().min(14, "Informe um telefone válido.").max(15, "Informe um telefone válido."),
  cpf_cnpj: z.string().min(14, "Informe seu CPF ou CNPJ.").max(18, "Informe seu CPF ou CNPJ."),
  cep: z.string().min(9, "Informe seu CEP."),
  street: z.string().trim().min(1, "Informe a rua do endereço."),
  number: z.string().trim().min(1, "Informe o número do endereço."),
  complement: z.string().optional(),
  neighborhood: z.string().trim().min(1, "Informe o bairro."),
  city: z.string().trim().min(1, "Informe a cidade."),
  state: z.string().trim().min(2, "Informe a sigla do estado.").max(2, "Use a sigla do estado (ex: SC)"),
  payment_method: z.enum(['mercadopago', 'pix'], { required_error: "Selecione um método de pagamento." }),
  recipient_type: z.enum(['self', 'other'], { required_error: "Informe quem irá receber o pedido." }),
  recipient_name: z.string().optional(),
}).superRefine((data, ctx) => {
  if (data.recipient_type === 'other' && !data.recipient_name?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Informe o nome de quem irá receber o pedido.",
      path: ['recipient_name'],
    });
  }
});

type CheckoutFormData = z.infer<typeof checkoutSchema>;

const isPassiveBenefit = (benefit: string) => {
  const b = benefit.toLowerCase();
  return b.includes('ponto') || b.includes('pré-venda') || b.includes('aniversário') || b.includes('acesso') || b.includes('atendimento') || b.includes('recorrente');
};

const isSelectableBenefit = (benefit: string) => {
  const b = benefit.toLowerCase();
  return b.includes('frete');
};

const getBenefitIcon = (benefit: string): LucideIcon => {
  const b = benefit.toLowerCase();
  if (b.includes('frete')) return Truck;
  if (b.includes('ponto')) return Star;
  if (b.includes('brinde')) return Package;
  if (b.includes('atendimento') || b.includes('suporte')) return Headphones;
  if (b.includes('aniversário') || b.includes('aniversario')) return Calendar;
  if (b.includes('recorrente') || b.includes('fidelidade')) return Repeat2;
  if (b.includes('pré-venda') || b.includes('pre-venda') || b.includes('acesso')) return Zap;
  if (b.includes('exclusiv') || b.includes('vip')) return Crown;
  if (b.includes('produto') || b.includes('desconto')) return ShoppingBag;
  return Gift;
};

// ─── Barra de progresso mobile ───────────────────────────────────────────────
const MobileStepBar = ({ step }: { step: 1 | 2 }) => (
  <div className="flex items-center justify-center gap-0 mb-6 lg:hidden">
    {/* Etapa 1 */}
    <div className="flex flex-col items-center">
      <div className={cn(
        "w-8 h-8 rounded-full flex items-center justify-center text-xs font-black transition-colors",
        step >= 1 ? "bg-sky-500 text-white" : "bg-stone-200 text-stone-400"
      )}>1</div>
      <span className={cn("text-[9px] font-black uppercase tracking-widest mt-1", step >= 1 ? "text-sky-600" : "text-stone-400")}>Entrega</span>
    </div>

    {/* Linha */}
    <div className={cn("h-0.5 w-12 mb-4 transition-colors", step >= 2 ? "bg-sky-500" : "bg-stone-200")} />

    {/* Etapa 2 */}
    <div className="flex flex-col items-center">
      <div className={cn(
        "w-8 h-8 rounded-full flex items-center justify-center text-xs font-black transition-colors",
        step >= 2 ? "bg-sky-500 text-white" : "bg-stone-200 text-stone-400"
      )}>2</div>
      <span className={cn("text-[9px] font-black uppercase tracking-widest mt-1", step >= 2 ? "text-sky-600" : "text-stone-400")}>Pagamento</span>
    </div>
  </div>
);

const CheckoutPage = () => {
  const navigate = useNavigate();
  const isMobile = useIsMobile();

  // Controla a etapa atual APENAS no mobile (1 = entrega, 2 = resumo+pagamento)
  const [mobileStep, setMobileStep] = useState<1 | 2>(1);

  const safeNavigate = useCallback((url: string, options?: { replace?: boolean }) => {
    navigate(url, { replace: !!options?.replace });
  }, [navigate]);

  const [items, setItems] = useState<DisplayItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [selectedCoupon, setSelectedCoupon] = useState<Coupon | null>(null);
  const [isCouponsModalOpen, setIsCouponsModalOpen] = useState(false);
  const [userPoints, setUserPoints] = useState<number | null>(null);
  const [isFetchingCep, setIsFetchingCep] = useState(false);
  const { enabled: isCardServiceEnabled, publicKey: mpPublicKey } = useMercadoPagoConfig();
  const { profile: authProfile } = useAuth();
  const isCreditCardEnabled = isCardServiceEnabled && !!user && authProfile?.id === user.id &&
    authProfile?.is_credit_card_enabled === true && authProfile?.is_blocked !== true;
  const [isVip, setIsVip] = useState(false);
  const [deliveryType, setDeliveryType] = useState<'local' | 'correios' | null>(null);
  const [shippingCost, setShippingCost] = useState<number>(0);
  const [isFreeShippingApplied, setIsFreeShippingApplied] = useState(false);
  const [isShippingAvailable, setIsShippingAvailable] = useState(true);
  const [shippingErrorMessage, setShippingErrorMessage] = useState('');
  const [isCheckingShipping, setIsCheckingShipping] = useState(false);
  const [donationAmount, setDonationAmount] = useState<number>(0);
  const [tierName, setTierName] = useState<string>('');
  const [isAddressComplete, setIsAddressComplete] = useState<boolean>(false);
  const [tierBenefits, setTierBenefits] = useState<string[]>([]);

  // ── Endereço de entrega selecionado no modal (vem do sessionStorage) ──────
  const [selectedDeliveryAddress, setSelectedDeliveryAddress] = useState<DeliveryAddress | null>(null);
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  // Indicador visual: endereço atendido via transportadora (badge informativa, não afeta cálculo de frete)
  const [isTransportadoraAddress, setIsTransportadoraAddress] = useState(false);

  type RecentOrder = { created_at: string; benefits_used?: string | null };
  const [recentOrders, setRecentOrders] = useState<RecentOrder[]>([]);
  const [selectedBenefits, setSelectedBenefits] = useState<string[]>([]);

  const [showMpForm, setShowMpForm] = useState(false);
  const [pendingOrderId, setPendingOrderId] = useState<number | null>(null);
  const [cardFormAmount, setCardFormAmount] = useState<number>(0);
  const [paymentNeedsReview, setPaymentNeedsReview] = useState(false);
  const [showCouponReminderModal, setShowCouponReminderModal] = useState(false);
  const [profileChecked, setProfileChecked] = useState(false);
  const [shippingTrigger, setShippingTrigger] = useState(0);
  const [isDonationModalOpen, setIsDonationModalOpen] = useState(false);

  const isMountedRef = useRef(true);
  const showMpFormRef = useRef(false);
  const pendingOrderIdRef = useRef<number | null>(null);
  const couponSectionRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<any>(null);
  const isVipRef = useRef(false);

  const { register, handleSubmit, setValue, getValues, watch, trigger, formState: { errors } } = useForm<CheckoutFormData>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: { payment_method: 'pix' },
  });

  const paymentMethod = watch('payment_method');
  const recipientType = watch('recipient_type');
  const watchedNeighborhood = watch('neighborhood');
  const watchedCity = watch('city');
  const watchedCep = watch('cep');
  const watchedAddressFields = watch(['email', 'first_name', 'last_name', 'phone', 'cpf_cnpj', 'cep', 'street', 'number', 'neighborhood', 'city', 'state', 'complement', 'recipient_type', 'recipient_name']);

  useEffect(() => {
    isMountedRef.current = true;
    window.scrollTo({ top: 0, behavior: 'instant' });
    return () => { isMountedRef.current = false; };
  }, []);

  // Manter refs sincronizados com os states para uso em closures de event listeners
  useEffect(() => { showMpFormRef.current = showMpForm; }, [showMpForm]);
  useEffect(() => { pendingOrderIdRef.current = pendingOrderId; }, [pendingOrderId]);

  useEffect(() => {
    if (!isCreditCardEnabled || !user || pendingOrderId) return;
    const savedId = sessionStorage.getItem('mp_pending_order_id');
    if (!savedId || !/^[1-9]\d*$/.test(savedId) || !Number.isSafeInteger(Number(savedId))) return;
    let active = true;
    const restore = async () => {
      const { data, error } = await supabase.from('orders').select('total_price,status,payment_method').eq('id', Number(savedId)).single();
      if (!active || error || !data) return;
      if (!['Aguardando Pagamento', 'Pendente'].includes(data.status)) {
        sessionStorage.removeItem('mp_pending_order_id');
        safeNavigate(`/confirmacao-pedido/${savedId}`);
        return;
      }
      const amount = Number(data.total_price);
      if (!['Cartão de Crédito', 'credit_card'].includes(data.payment_method) || !Number.isFinite(amount) || amount <= 0) return;
      const { data: payment, error: paymentError } = await supabase.functions.invoke('get-mercadopago-payment', { body: { order_id: Number(savedId) } });
      if (!active) return;
      if (!paymentError && payment?.status === 'approved') {
        sessionStorage.removeItem('mp_pending_order_id');
        safeNavigate(`/confirmacao-pedido/${savedId}`);
        return;
      }
      setPaymentNeedsReview(!!paymentError || !['not_started', 'rejected', 'cancelled'].includes(payment?.status));
      setPendingOrderId(Number(savedId));
      setCardFormAmount(amount);
      setValue('payment_method', 'mercadopago');
      setShowMpForm(true);
    };
    void restore();
    return () => { active = false; };
  }, [isCreditCardEnabled, user, pendingOrderId, safeNavigate, setValue]);
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    // Se há endereço selecionado no modal, só precisamos checar os dados pessoais do perfil
    if (selectedDeliveryAddress) {
      const data = getValues();
      const isRecipientComplete = data.recipient_type === 'self' || (data.recipient_type === 'other' && !!data.recipient_name?.trim());
      const isComplete =
        !!data.email?.trim() &&
        !!data.first_name?.trim() &&
        !!data.last_name?.trim() &&
        (data.phone?.length ?? 0) >= 14 &&
        (data.cpf_cnpj?.length ?? 0) >= 14 &&
        !!selectedDeliveryAddress.street?.trim() &&
        !!selectedDeliveryAddress.number?.trim() &&
        !!selectedDeliveryAddress.neighborhood?.trim() &&
        !!selectedDeliveryAddress.city?.trim() &&
        !!selectedDeliveryAddress.state?.trim() &&
        isRecipientComplete;
      setIsAddressComplete(isComplete);
      return;
    }
    const data = getValues();
    const isRecipientComplete = data.recipient_type === 'self' || (data.recipient_type === 'other' && !!data.recipient_name?.trim());
    const isComplete =
      !!data.email?.trim() &&
      !!data.first_name?.trim() &&
      !!data.last_name?.trim() &&
      (data.phone?.length ?? 0) >= 14 &&
      (data.cpf_cnpj?.length ?? 0) >= 14 &&
      (data.cep?.length ?? 0) >= 9 &&
      !!data.street?.trim() &&
      !!data.number?.trim() &&
      !!data.neighborhood?.trim() &&
      !!data.city?.trim() &&
      !!data.state?.trim() &&
      isRecipientComplete;
    setIsAddressComplete(isComplete);
  }, [watchedAddressFields, getValues, selectedDeliveryAddress]);

  const getItemPrice = useCallback((item: DisplayItem) => {
    if (paymentMethod === 'pix' && item.pixPrice && item.pixPrice > 0) return item.pixPrice;
    return item.price;
  }, [paymentMethod]);

  const subtotal = items.reduce((acc, item) => acc + getItemPrice(item) * item.quantity, 0);
  const hasShippingCoupon = selectedCoupon?.discount_type === 'shipping' || selectedCoupon?.discount_type === 'free_shipping';
  const couponDiscount = hasShippingCoupon ? 0 : selectedCoupon?.discount_type === 'percentage'
    ? subtotal * selectedCoupon.discount_value / 100 : selectedCoupon?.discount_value ?? 0;
  const discount = Math.min(subtotal, Math.max(0, couponDiscount));
  const total = Math.max(0, subtotal - discount) + shippingCost + donationAmount;

  // Refs para subtotal e discount — usados dentro de callbacks sem criar dependências que causem loops
  const subtotalRef = useRef(subtotal);
  const discountRef = useRef(discount);
  useEffect(() => { subtotalRef.current = subtotal; }, [subtotal]);
  useEffect(() => { discountRef.current = discount; }, [discount]);

  const fetchCartItems = useCallback(async () => {
    const localCart = getLocalCart();
    if (localCart.length === 0) {
      // Não redirecionar se já existe um pedido em andamento (pagamento com cartão)
      if (pendingOrderIdRef.current) return;
      if (isMountedRef.current) safeNavigate('/', { replace: true });
      return;
    }
    const productIds = localCart.filter(i => i.itemType === 'product').map(i => i.itemId);
    const promotionIds = localCart.filter(i => i.itemType === 'promotion').map(i => i.itemId);
    const variantIds = localCart.filter(i => i.variantId).map(i => i.variantId!);

    const [productsRes, promotionsRes, variantsRes] = await Promise.all([
      productIds.length > 0
        ? supabase.from('products').select('id, name, price, pix_price, image_url').in('id', productIds)
        : Promise.resolve({ data: [] }),
      promotionIds.length > 0
        ? supabase.from('promotions').select('id, name, price, pix_price, image_url').in('id', promotionIds)
        : Promise.resolve({ data: [] }),
      variantIds.length > 0
        ? supabase.from('product_variants').select('id, price, pix_price, flavor_id, color, size, ohms').in('id', variantIds)
        : Promise.resolve({ data: [] }),
    ]);

    const products = (productsRes as any).data;
    const promotions = (promotionsRes as any).data;
    const variants = (variantsRes as any).data;

    // Buscar nomes dos sabores
    const flavorIds = (variants || []).filter((v: any) => v.flavor_id).map((v: any) => v.flavor_id);
    const { data: flavorsData } = flavorIds.length > 0
      ? await supabase.from('flavors').select('id, name').in('id', flavorIds)
      : { data: [] };

    const finalItems = localCart.map((cartItem): DisplayItem | null => {
      if (cartItem.itemType === 'product') {
        const product = (productsRes as any).data?.find((p: any) => p.id === cartItem.itemId);
        if (!product) return null;

        let price = product.price ?? 0;
        let pixPrice = product.pix_price ?? null;
        let label = '';

        if (cartItem.variantId) {
          const variant = (variantsRes as any).data?.find((v: any) => v.id === cartItem.variantId);
          if (variant) {
            price = variant.price ?? 0;
            pixPrice = variant.pix_price ?? null;

            const fName = variant.flavor_id ? flavorsData?.find(f => f.id === variant.flavor_id)?.name : '';
            const parts: string[] = [];
            if (fName) parts.push(fName);
            if (variant.color) parts.push(variant.color);
            if (variant.size) parts.push(variant.size);
            if (variant.ohms) parts.push(formatVariantResistance(variant.ohms));

            const built = parts.join(' · ').trim();
            if (built) {
              label = built;
            } else {
              label = 'Variação selecionada';
            }
          }
        }

        return {
          id: cartItem.itemId,
          itemId: cartItem.itemId,
          itemType: cartItem.itemType,
          quantity: cartItem.quantity,
          name: product.name,
          price: price,
          pixPrice: pixPrice,
          image_url: product.image_url || '',
          variant_label: label || undefined,
        };
      } else {
        const promo = (promotionsRes as any).data?.find((p: any) => p.id === cartItem.itemId);
        if (!promo) return null;
        return {
          id: cartItem.itemId,
          itemId: cartItem.itemId,
          itemType: cartItem.itemType,
          quantity: cartItem.quantity,
          name: promo.name,
          price: promo.price ?? 0,
          pixPrice: promo.pix_price ?? null,
          image_url: promo.image_url || '',
        };
      }
    }).filter((i): i is DisplayItem => i !== null);

    if (isMountedRef.current) setItems(finalItems);
  }, [safeNavigate]);

  const baseShippingCostRef = useRef<number>(0);
  const [baseShippingCostState, setBaseShippingCostState] = useState<number>(0);

  // Helper: verifica regras de frete grátis por valor e aplica se qualificar
  const applyFreeShippingRules = useCallback(async (base: number, effectiveSubtotal: number) => {
    if (base <= 0 || !isMountedRef.current) return;
    const { data } = await supabase
      .from('free_shipping_rules')
      .select('shipping_price, min_order_value')
      .eq('is_active', true);
    if (!isMountedRef.current || !data) return;
    const qualifies = hasShippingCoupon || data.some((r: any) =>
      Number(r.shipping_price) === base && effectiveSubtotal >= Number(r.min_order_value));
    if (qualifies) {
      setShippingCost(0);
      setIsFreeShippingApplied(true);
    } else {
      setShippingCost(base);
      setIsFreeShippingApplied(false);
    }
  }, [hasShippingCoupon]);

  // ── Helper: aplica endereço de entrega selecionado nos campos do form ──────
  const applyDeliveryAddress = useCallback((addr: DeliveryAddress) => {
    const opts = { shouldValidate: true, shouldDirty: true, shouldTouch: true } as const;
    setValue('cep', addr.cep ? maskCep(addr.cep) : '', opts);
    setValue('street', addr.street, opts);
    setValue('number', addr.number, opts);
    setValue('complement', addr.complement || '', opts);
    setValue('neighborhood', addr.neighborhood, opts);
    setValue('city', addr.city, opts);
    setValue('state', addr.state.toUpperCase(), opts);
    setValue('recipient_type', addr.recipientType, opts);
    setValue('recipient_name', addr.recipientName || '', opts);
  }, [setValue]);

  // ── Calcula frete diretamente a partir de um endereço (sem depender do watch) ──
  const calculateShippingFromAddress = useCallback(async (neighborhood: string, city: string, cep: string) => {
    if (!isMountedRef.current) return;

    const rawCep = cep.replace(/\D/g, '');
    const hasValidCep = rawCep.length === 8;

    if (!city.trim() && !hasValidCep) return;

    setIsCheckingShipping(true);
    setShippingErrorMessage('');

    try {
      const { data, error } = await supabase.rpc('get_shipping_rate', {
        p_neighborhood: neighborhood.trim(),
        p_city: city.trim(),
        p_cep: hasValidCep ? rawCep : null,
      });
      if (!isMountedRef.current) return;

      if (!error && data !== null && data !== undefined && Number(data) > 0) {
        const base = Number(data);
        baseShippingCostRef.current = base;
        setBaseShippingCostState(base);
        setIsShippingAvailable(true);
        setShippingErrorMessage('');
        // Verifica frete grátis por valor imediatamente
        const effectiveSubtotal = Math.max(0, subtotalRef.current - discountRef.current);
        await applyFreeShippingRules(base, effectiveSubtotal);
      } else {
        baseShippingCostRef.current = 0;
        setBaseShippingCostState(0);
        setShippingCost(0);
        setIsFreeShippingApplied(false);
        setIsShippingAvailable(false);
        setShippingErrorMessage(
          'Ainda não temos uma taxa de frete cadastrada para este endereço. Fale com a gente pelo WhatsApp para confirmar o valor antes de finalizar a compra.'
        );
      }
    } catch {
      if (isMountedRef.current) {
        baseShippingCostRef.current = 0;
        setBaseShippingCostState(0);
        setShippingCost(0);
        setIsShippingAvailable(false);
        setShippingErrorMessage(
          'Não foi possível calcular o frete automaticamente. Recarregue a página ou fale com a gente pelo WhatsApp.'
        );
      }
    } finally {
      if (isMountedRef.current) setIsCheckingShipping(false);
    }
  }, [selectedBenefits, selectedCoupon, applyFreeShippingRules]);

  // ── Badge informativa: verifica se o endereço selecionado é atendido via transportadora ──
  useEffect(() => {
    let cancelled = false;
    if (!selectedDeliveryAddress) {
      setIsTransportadoraAddress(false);
      return;
    }
    (async () => {
      try {
        const { data: localRate } = await supabase.rpc('get_shipping_rate', {
          p_neighborhood: selectedDeliveryAddress.neighborhood || '',
          p_city: selectedDeliveryAddress.city || '',
          p_cep: null,
        });
        if (cancelled) return;
        if (localRate !== null && localRate !== undefined && Number(localRate) > 0) {
          setIsTransportadoraAddress(false);
          return;
        }

        const cleanedCep = (selectedDeliveryAddress.cep || '').replace(/\D/g, '');
        if (cleanedCep.length !== 8) { setIsTransportadoraAddress(false); return; }

        const { data: zones } = await supabase
          .from('shipping_zones')
          .select('cep_start, cep_end');
        if (cancelled) return;

        const cepNum = parseInt(cleanedCep, 10);
        const matched = (zones || []).some((zone: any) => {
          const start = parseInt((zone.cep_start || '').replace(/\D/g, ''), 10);
          const end = parseInt((zone.cep_end || '').replace(/\D/g, ''), 10);
          return cepNum >= start && cepNum <= end;
        });
        setIsTransportadoraAddress(matched);
      } catch {
        if (!cancelled) setIsTransportadoraAddress(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedDeliveryAddress]);

  const fetchUserData = useCallback(async (currentUser: any) => {
    const [profileRes, userCouponsRes, ordersRes, addressesRes] = await Promise.all([
      supabase.from('profiles').select('*, loyalty_tiers ( name, benefits )').eq('id', currentUser.id).single(),
      supabase.from('user_coupons').select('id, expires_at, coupon_id').eq('user_id', currentUser.id).eq('is_used', false).gt('expires_at', new Date().toISOString()),
      supabase.from('orders').select('created_at, benefits_used').eq('user_id', currentUser.id).neq('status', 'Cancelado').order('created_at', { ascending: false }).limit(10),
      supabase.from('user_addresses').select('id, label, cep, street, number, complement, neighborhood, city, state').eq('user_id', currentUser.id).order('created_at', { ascending: false }).limit(1),
    ]);

    const profile = profileRes.data;
    if (profile && isMountedRef.current) {
      setIsVip(!!profile.is_vip);
      isVipRef.current = !!profile.is_vip;
      if (profile.loyalty_tiers) { setTierName(profile.loyalty_tiers.name); setTierBenefits(profile.loyalty_tiers.benefits || []); }
      setValue('payment_method', 'pix');
      const fields: (keyof CheckoutFormData)[] = ['email', 'first_name', 'last_name', 'phone', 'cep', 'street', 'number', 'neighborhood', 'city', 'state', 'complement', 'cpf_cnpj'];
      const svOpts = { shouldValidate: true, shouldDirty: true, shouldTouch: true } as const;
      fields.forEach(f => {
        let val = profile[f] || '';
        if (f === 'email') val = currentUser.email || '';
        if (f === 'phone') val = val ? maskPhone(val) : '';
        if (f === 'cep') val = val ? maskCep(val) : '';
        if (f === 'cpf_cnpj') val = val ? maskCpfCnpj(val) : '';
        // @ts-ignore
        setValue(f, val, svOpts);
      });
      setUserPoints(profile.points);
    }

    // ── Verificar se há endereço selecionado no sessionStorage ────────────────
    // Sobrescreve os campos de endereço do perfil com o endereço escolhido no modal
    // e dispara o cálculo de frete IMEDIATAMENTE com os dados do endereço selecionado
    const savedAddressRaw = sessionStorage.getItem('selected_delivery_address');
    if (savedAddressRaw) {
      try {
        const savedAddress: DeliveryAddress = JSON.parse(savedAddressRaw);
        if (isMountedRef.current) {
          setSelectedDeliveryAddress(savedAddress);
          applyDeliveryAddress(savedAddress);
          // Calcula frete direto com os dados do endereço — sem esperar o watch reagir
          calculateShippingFromAddress(
            savedAddress.neighborhood,
            savedAddress.city,
            savedAddress.cep || ''
          );
        }
      } catch {
        sessionStorage.removeItem('selected_delivery_address');
      }
    } else {
      // Sem endereço escolhido nesta sessão: usa o endereço salvo mais recente
      // da lista de endereços (fonte confiável) em vez do campo solto do perfil,
      // que costuma ficar desatualizado/divergente da lista de endereços do usuário.
      const mostRecentSaved = addressesRes.data?.[0];
      if (mostRecentSaved && isMountedRef.current) {
        const savedAddress: DeliveryAddress = {
          id: mostRecentSaved.id,
          source: 'saved',
          label: mostRecentSaved.label || undefined,
          cep: mostRecentSaved.cep || '',
          street: mostRecentSaved.street,
          number: mostRecentSaved.number,
          complement: mostRecentSaved.complement || undefined,
          neighborhood: mostRecentSaved.neighborhood,
          city: mostRecentSaved.city,
          state: mostRecentSaved.state,
        };
        setSelectedDeliveryAddress(savedAddress);
        applyDeliveryAddress(savedAddress);
        sessionStorage.setItem('selected_delivery_address', JSON.stringify(savedAddress));
        calculateShippingFromAddress(savedAddress.neighborhood, savedAddress.city, savedAddress.cep || '');
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    // Busca os dados dos cupons separadamente para não depender da RLS da tabela coupons
    const rawUserCoupons = userCouponsRes.data || [];
    if (rawUserCoupons.length > 0 && isMountedRef.current) {
      const couponIds = rawUserCoupons.map((uc: any) => uc.coupon_id);
      const { data: couponsData } = await supabase
        .from('coupons')
        .select('id, name, discount_value, discount_type, minimum_order_value')
        .in('id', couponIds);

      const mergedCoupons = rawUserCoupons
        .map((uc: any) => {
          const coupon = (couponsData || []).find((c: any) => c.id === uc.coupon_id);
          if (!coupon) return null;
          return {
            user_coupon_id: uc.id,
            name: coupon.name,
            discount_value: coupon.discount_value,
            discount_type: coupon.discount_type,
            minimum_order_value: coupon.minimum_order_value,
            expires_at: uc.expires_at,
          };
        })
        .filter(Boolean) as Coupon[];

      setCoupons(mergedCoupons);
    }

    if (ordersRes.data && isMountedRef.current) setRecentOrders(ordersRes.data);

    if (isMountedRef.current) setTimeout(() => {
      if (isMountedRef.current) {
        setProfileChecked(true);
        // Só dispara o shippingTrigger se NÃO há endereço do sessionStorage
        // (caso contrário o frete já foi calculado diretamente acima)
        if (!sessionStorage.getItem('selected_delivery_address')) {
          setTimeout(() => {
            if (isMountedRef.current) setShippingTrigger(t => t + 1);
          }, 200);
        }
      }
    }, 100);
  }, [setValue, applyDeliveryAddress, calculateShippingFromAddress]);

  // ── Handler: quando o usuário confirma um novo endereço no modal ──────────
  const handleAddressModalConfirm = useCallback((address: DeliveryAddress) => {
    sessionStorage.setItem('selected_delivery_address', JSON.stringify(address));
    setSelectedDeliveryAddress(address);
    applyDeliveryAddress(address);
    setIsAddressModalOpen(false);
    // Calcula frete imediatamente com os dados do novo endereço
    calculateShippingFromAddress(address.neighborhood, address.city, address.cep || '');
  }, [applyDeliveryAddress, calculateShippingFromAddress]);

  const getBenefitInfo = (benefit: string) => {
    const lowerBenefit = benefit.toLowerCase();
    const now = new Date();

    if (lowerBenefit.includes('semana')) {
      const usedThisWeek = recentOrders.some(o =>
        o.benefits_used &&
        o.benefits_used.includes(benefit) &&
        isSameWeek(new Date(o.created_at), now, { locale: ptBR })
      );
      if (usedThisWeek) {
        const endOfCurrentWeek = endOfWeek(now, { locale: ptBR });
        const daysToRenew = differenceInDays(endOfCurrentWeek, now) + 1;
        return { status: 'used', label: `Renova em ${daysToRenew} dias`, color: 'text-stone-400 bg-stone-100 border-stone-200' };
      } else {
        const endOfCurrentWeek = endOfWeek(now, { locale: ptBR });
        const daysLeft = differenceInDays(endOfCurrentWeek, now);
        return { status: 'available', label: daysLeft === 0 ? 'Expira HOJE!' : `Expira em ${daysLeft} dias`, color: 'text-sky-600 bg-sky-50 border-sky-200' };
      }
    }

    return { status: 'active', label: 'Ativo', color: 'text-emerald-600 bg-emerald-50 border-emerald-200' };
  };

  const handleRedemption = useCallback(() => { if (user) { fetchUserData(user); } }, [user, fetchUserData]);

  useEffect(() => {
    const loadCheckout = async () => {
      const timeoutId = setTimeout(() => {
        if (isMountedRef.current) setLoading(false);
      }, 8000);

      try {
        const { data: { session } } = await supabase.auth.getSession();
        const u = session?.user;

        if (!u) {
          if (isMountedRef.current) safeNavigate('/login', { replace: true });
          clearTimeout(timeoutId);
          return;
        }

        if (isMountedRef.current) setUser(u);
        await fetchUserData(u);
        await fetchCartItems();
      } catch (e) {
        console.error('[CheckoutPage] loadCheckout error:', e);
      } finally {
        clearTimeout(timeoutId);
        if (isMountedRef.current) setLoading(false);
      }
    };

    loadCheckout();

    let hiddenAt = 0;
    const THRESHOLD_MS = 30_000;
    const isFetchingRefLocal = { current: false };

    const schedule = (cb: () => void) => {
      if ((window as any).requestIdleCallback) {
        (window as any).requestIdleCallback(cb, { timeout: 2000 });
      } else {
        setTimeout(cb, 500);
      }
    };

    const refetch = async () => {
      if (showMpFormRef.current) return;
      if (isFetchingRefLocal.current) return;
      isFetchingRefLocal.current = true;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) await fetchUserData(session.user);
        await fetchCartItems();
      } catch { /* ignore */ } finally {
        isFetchingRefLocal.current = false;
      }
    };

    const handleVisibility = () => {
      try {
        if (document.hidden) {
          hiddenAt = Date.now();
        } else {
          if (!hiddenAt) return;
          const elapsed = Date.now() - hiddenAt;
          hiddenAt = 0;
          if (elapsed > THRESHOLD_MS && !isFetchingRefLocal.current) schedule(refetch);
        }
      } catch { /* ignore */ }
    };

    const handleFocus = () => {
      try {
        if (hiddenAt && (Date.now() - hiddenAt) > THRESHOLD_MS && !isFetchingRefLocal.current) {
          hiddenAt = 0;
          schedule(refetch);
        }
      } catch { /* ignore */ }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [fetchUserData, fetchCartItems]);

  const handleCouponChange = (val: string) => {
    if (val === 'none') { setSelectedCoupon(null); return; }
    const coupon = coupons.find(c => c.user_coupon_id.toString() === val);
    if (coupon) {
      if (subtotal < coupon.minimum_order_value) {
        showError(`O valor mínimo para este cupom é de R$ ${coupon.minimum_order_value.toFixed(2).replace('.', ',')}`);
        setSelectedCoupon(null);
      } else { setSelectedCoupon(coupon); }
    }
  };

  const handleCepLookup = async () => {
    const cep = getValues('cep');
    const cleanedCep = cep.replace(/\D/g, '');
    if (cleanedCep.length !== 8) { showError("CEP inválido."); return; }
    setIsFetchingCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cleanedCep}/json/`);
      if (!res.ok) { showError('Erro ao buscar CEP. Tente novamente.'); return; }
      const data = await res.json();
      if (data.erro) { showError('CEP não encontrado. Verifique e tente novamente.'); return; }
      setValue('street', data.logradouro || '');
      setValue('neighborhood', data.bairro || '');
      setValue('city', data.localidade || '');
      setValue('state', data.uf || '');
      setDeliveryType('local');
    } catch { showError("Erro ao buscar CEP."); } finally { if (isMountedRef.current) setIsFetchingCep(false); }
  };

  const calculateShipping = useCallback(async () => {
    if (!isMountedRef.current) return;

    const formValues = getValues();
    const rawCep = (formValues.cep || '').replace(/\D/g, '');
    const hasValidCep = rawCep.length === 8;
    const city = formValues.city?.trim() || '';
    const neighborhood = formValues.neighborhood?.trim() || '';

    if (!city && !hasValidCep) {
      baseShippingCostRef.current = 0;
      setBaseShippingCostState(0);
      setShippingCost(0);
      setIsFreeShippingApplied(false);
      setIsShippingAvailable(true);
      setShippingErrorMessage('');
      return;
    }

    setIsCheckingShipping(true);
    setShippingErrorMessage('');

    try {
      const { data, error } = await supabase.rpc('get_shipping_rate', {
        p_neighborhood: neighborhood,
        p_city: city,
        p_cep: hasValidCep ? rawCep : null,
      });
      if (!isMountedRef.current) return;

      if (!error && data !== null && data !== undefined && Number(data) > 0) {
        const rate = Number(data);
        baseShippingCostRef.current = rate;
        setBaseShippingCostState(rate);
        setIsShippingAvailable(true);
        setShippingErrorMessage('');
        // Verifica frete grátis por valor imediatamente
        const effectiveSubtotal = Math.max(0, subtotalRef.current - discountRef.current);
        await applyFreeShippingRules(rate, effectiveSubtotal);
      } else {
        baseShippingCostRef.current = 0;
        setBaseShippingCostState(0);
        setShippingCost(0);
        setIsFreeShippingApplied(false);
        setIsShippingAvailable(false);
        setShippingErrorMessage(
          'Ainda não temos uma taxa de frete cadastrada para este endereço. Fale com a gente pelo WhatsApp para confirmar o valor antes de finalizar a compra.'
        );
      }
    } catch {
      if (isMountedRef.current) {
        baseShippingCostRef.current = 0;
        setBaseShippingCostState(0);
        setShippingCost(0);
        setIsShippingAvailable(false);
        setShippingErrorMessage(
          'Não foi possível calcular o frete automaticamente. Recarregue a página ou fale com a gente pelo WhatsApp.'
        );
      }
    } finally {
      if (isMountedRef.current) setIsCheckingShipping(false);
    }
  }, [deliveryType, selectedBenefits, selectedCoupon, getValues, applyFreeShippingRules]);

  useEffect(() => {
    const timeoutId = setTimeout(calculateShipping, 500);
    return () => clearTimeout(timeoutId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedNeighborhood, watchedCity, watchedCep, selectedBenefits, deliveryType, shippingTrigger]);

  // Quando cupom ou subtotal mudam, re-aplica regras de frete grátis por valor
  // sem precisar recalcular o frete do servidor (base já está em cache)
  useEffect(() => {
    const base = baseShippingCostRef.current;
    if (base <= 0) return;
    const effectiveSubtotal = Math.max(0, subtotalRef.current - discountRef.current);
    applyFreeShippingRules(base, effectiveSubtotal);
  }, [subtotal, discount, selectedCoupon, applyFreeShippingRules]);

  const handleMobileNextStep = async () => {
    const valid = await trigger([
      'email', 'first_name', 'last_name', 'phone', 'cpf_cnpj',
      'cep', 'street', 'number', 'neighborhood', 'city', 'state',
      'recipient_type', 'recipient_name',
    ]);
    if (!valid) {
      showError("Confira os dados obrigatórios da entrega antes de continuar. Preencha os campos marcados com *.");
      return;
    }
    setMobileStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const syncAddressToProfile = async (data: CheckoutFormData) => {
    if (!userRef.current) return;
    try {
      await supabase.from('profiles').update({
        cep: data.cep.replace(/\D/g, ''),
        street: data.street.trim(),
        number: data.number.trim(),
        complement: data.complement?.trim() || null,
        neighborhood: data.neighborhood.trim(),
        city: data.city.trim(),
        state: data.state.trim().toUpperCase(),
        phone: data.phone.replace(/\D/g, ''),
        cpf_cnpj: data.cpf_cnpj.replace(/\D/g, ''),
        first_name: data.first_name.trim(),
        last_name: data.last_name.trim(),
        }).eq('id', userRef.current.id);
    } catch (e) {
      logger.warn('[CheckoutPage] syncAddressToProfile silently failed:', e);
    }
  };

  const getRecipientNote = (data: CheckoutFormData): string | null => {
    if (data.recipient_type === 'other' && data.recipient_name?.trim()) {
      return `Pedido será recebido por: ${data.recipient_name.trim()}`;
    }
    return null;
  };

  const handlePixPayment = async (data: CheckoutFormData) => {
    const toastId = showLoading("Criando seu pedido PIX...");
    try {
      const cartItems = getLocalCart();
      if (cartItems.length === 0) {
        throw new Error('Seu carrinho está vazio. Adicione produtos antes de finalizar o pedido.');
      }

      if (!isShippingAvailable && !isFreeShippingApplied) {
        throw new Error(shippingErrorMessage || 'Não conseguimos calcular o frete para esse endereço. Confira o bairro e a cidade ou fale com a gente para ajudar você.');
      }
      const pixFieldsToValidate: (keyof CheckoutFormData)[] = selectedDeliveryAddress
        ? ['email', 'first_name', 'last_name', 'phone', 'cpf_cnpj', 'recipient_type', 'recipient_name']
        : ['email', 'first_name', 'last_name', 'phone', 'cpf_cnpj', 'cep', 'street', 'number', 'neighborhood', 'city', 'state', 'recipient_type', 'recipient_name'];
      const formValid = await trigger(pixFieldsToValidate);
      if (!formValid) {
        throw new Error('Confira os campos obrigatórios marcados com * antes de finalizar o pedido.');
      }

      if (!userRef.current) throw new Error('Sessão expirada. Faça login novamente.');

      // Mescla endereço do modal quando disponível
      const shippingData = selectedDeliveryAddress
        ? { ...data, cep: selectedDeliveryAddress.cep || data.cep, street: selectedDeliveryAddress.street, number: selectedDeliveryAddress.number, complement: selectedDeliveryAddress.complement || '', neighborhood: selectedDeliveryAddress.neighborhood, city: selectedDeliveryAddress.city, state: selectedDeliveryAddress.state }
        : data;

      // Garantir que o frete está calculado — se shippingCost=0 mas há endereço, recalcula agora
      let confirmedShippingCost = shippingCost;
      if (!isFreeShippingApplied && confirmedShippingCost <= 0 && baseShippingCostRef.current > 0) {
        confirmedShippingCost = baseShippingCostRef.current;
      }
      if (!isFreeShippingApplied && confirmedShippingCost <= 0) {
        const addr = selectedDeliveryAddress;
        const neighborhood = addr ? addr.neighborhood : data.neighborhood;
        const city = addr ? addr.city : data.city;
        const cep = (addr ? addr.cep : data.cep || '').replace(/\D/g, '');
        if (neighborhood && city) {
          const { data: rateData } = await supabase.rpc('get_shipping_rate', {
            p_neighborhood: neighborhood,
            p_city: city,
            p_cep: cep.length === 8 ? cep : null,
          });
          if (rateData !== null && rateData !== undefined && Number(rateData) > 0) {
            confirmedShippingCost = Number(rateData);
            baseShippingCostRef.current = confirmedShippingCost;
            setShippingCost(confirmedShippingCost);
          }
        }
      }

      const bStrings = [...tierBenefits.filter(isPassiveBenefit), ...selectedBenefits];
      const { data: o, error: err } = await supabase.rpc('create_pending_order_from_local_cart', {
        shipping_cost_input: confirmedShippingCost,
        shipping_address_input: shippingData,
        cart_items_input: getLocalCart(),
        user_coupon_id_input: selectedCoupon?.user_coupon_id,
        benefits_input: bStrings.length ? `Nível ${tierName}: ${bStrings.join(', ')}` : null,
        payment_method_input: 'pix',
        donation_amount_input: donationAmount,
        recipient_note_input: getRecipientNote(data),
      });
      if (err) throw err;
      const raw: any = (o as any)?.new_order_id ?? (o as any)?.order_id ?? (o as any)?.id ?? o;
      const createdOrderId: number = typeof raw === 'string' ? Number(raw) : raw;

      syncAddressToProfile(data);

      if (!isMountedRef.current) return;
      dismissToast(toastId);
      clearLocalCart();
      sessionStorage.removeItem('mp_pending_order_id');
      sessionStorage.removeItem('selected_delivery_address');

      safeNavigate(`/confirmacao-pedido/${createdOrderId}`);
    } catch (e: any) {
      if (isMountedRef.current) {
        dismissToast(toastId);
        showError(e.message || "Erro ao criar pedido PIX.");
      }
    }
  };

  const handlePrepareCardPayment = async (data: CheckoutFormData) => {
    if (!isCreditCardEnabled) {
      showError(isCardServiceEnabled
        ? 'Pagamento com cartão não está liberado para sua conta. Utilize Pix.'
        : 'Pagamento com cartão em manutenção. Finalize seu pedido com Pix.');
      return;
    }
    const existingCardOrder = sessionStorage.getItem('mp_pending_order_id');
    if (existingCardOrder && /^[1-9]\d*$/.test(existingCardOrder) && Number.isSafeInteger(Number(existingCardOrder))) {
      safeNavigate(`/confirmacao-pedido/${existingCardOrder}`);
      return;
    }
    const cartItems = getLocalCart();
    if (cartItems.length === 0) {
      showError('Seu carrinho está vazio. Adicione produtos antes de finalizar o pedido.');
      return;
    }

    if (!isShippingAvailable && !isFreeShippingApplied) {
      showError(shippingErrorMessage || 'Não conseguimos calcular o frete para esse endereço. Confira o bairro e a cidade ou fale com a gente para ajudar você.');
      return;
    }
    // Validação manual dos campos pessoais (não depende do schema Zod dos campos de endereço)
    const v = getValues();
    const personalOk =
      v.email?.trim() && v.email.includes('@') &&
      v.first_name?.trim().length >= 2 &&
      v.last_name?.trim().length >= 2 &&
      (v.phone?.length ?? 0) >= 14 &&
      (v.cpf_cnpj?.length ?? 0) >= 14;
    if (!personalOk) {
      showError('Confira os campos obrigatórios marcados com * antes de finalizar o pedido.');
      return;
    }
    const recipientOk = v.recipient_type === 'self' || (v.recipient_type === 'other' && !!v.recipient_name?.trim());
    if (!recipientOk) {
      const formValid = await trigger(['recipient_type', 'recipient_name']);
      if (!formValid) {
        showError('Informe quem irá receber o pedido antes de finalizar.');
        return;
      }
    }
    if (!selectedDeliveryAddress) {
      // Sem endereço do modal: valida campos de endereço do form normalmente
      const formValid = await trigger(['cep', 'street', 'number', 'neighborhood', 'city', 'state']);
      if (!formValid) {
        showError('Confira os campos obrigatórios marcados com * antes de finalizar o pedido.');
        return;
      }
    }
    if (!userRef.current) { showError('Sessão expirada. Faça login novamente.'); return; }

    const toastId = showLoading("Preparando pagamento...");

    // Mescla endereço do modal quando disponível
    const shippingData = selectedDeliveryAddress
      ? { ...data, cep: selectedDeliveryAddress.cep || data.cep, street: selectedDeliveryAddress.street, number: selectedDeliveryAddress.number, complement: selectedDeliveryAddress.complement || '', neighborhood: selectedDeliveryAddress.neighborhood, city: selectedDeliveryAddress.city, state: selectedDeliveryAddress.state }
      : data;

    try {
      // Garantir que o frete está calculado — se shippingCost=0 mas há endereço, recalcula agora
      let confirmedShippingCost = shippingCost;
      console.log('[CheckoutPage] handlePrepareCardPayment - shippingCost state:', shippingCost, 'baseShippingCostRef:', baseShippingCostRef.current, 'isFreeShippingApplied:', isFreeShippingApplied);
      if (!isFreeShippingApplied && confirmedShippingCost <= 0 && baseShippingCostRef.current > 0) {
        confirmedShippingCost = baseShippingCostRef.current;
        console.log('[CheckoutPage] Usando baseShippingCostRef:', confirmedShippingCost);
      }
      if (!isFreeShippingApplied && confirmedShippingCost <= 0) {
        const addr = selectedDeliveryAddress;
        const neighborhood = addr ? addr.neighborhood : data.neighborhood;
        const city = addr ? addr.city : data.city;
        const cep = (addr ? addr.cep : data.cep || '').replace(/\D/g, '');
        console.log('[CheckoutPage] Recalculando frete via RPC para:', { neighborhood, city, cep });
        if (neighborhood && city) {
          const { data: rateData } = await supabase.rpc('get_shipping_rate', {
            p_neighborhood: neighborhood,
            p_city: city,
            p_cep: cep.length === 8 ? cep : null,
          });
          console.log('[CheckoutPage] RPC get_shipping_rate retornou:', rateData);
          if (rateData !== null && rateData !== undefined && Number(rateData) > 0) {
            confirmedShippingCost = Number(rateData);
            baseShippingCostRef.current = confirmedShippingCost;
            setShippingCost(confirmedShippingCost);
          }
        }
      }
      console.log('[CheckoutPage] confirmedShippingCost final para o pedido:', confirmedShippingCost);

      const bStrings = [...tierBenefits.filter(isPassiveBenefit), ...selectedBenefits];
      const { data: orderData, error: orderError } = await supabase.rpc('create_pending_order_from_local_cart', {
        shipping_cost_input: confirmedShippingCost,
        shipping_address_input: shippingData,
        cart_items_input: getLocalCart(),
        user_coupon_id_input: selectedCoupon?.user_coupon_id,
        benefits_input: bStrings.length ? `Nível ${tierName}: ${bStrings.join(', ')}` : null,
        payment_method_input: 'Cartão de Crédito',
        donation_amount_input: donationAmount,
        recipient_note_input: getRecipientNote(data),
      });
      if (orderError) throw new Error(orderError.message || "Erro ao criar pedido.");
      const raw: any = (orderData as any)?.new_order_id ?? (orderData as any)?.order_id ?? (orderData as any)?.id ?? orderData;
      const orderId: number = typeof raw === 'string' ? Number(raw) : raw;

      if (!orderId || !Number.isFinite(Number(orderId))) throw new Error('Não foi possível criar o pedido.');

      syncAddressToProfile(data);

      const { data: orderRow, error: amountError } = await supabase
        .from('orders')
        .select('total_price')
        .eq('id', orderId)
        .single();
      const realAmount = Number(orderRow?.total_price);
      if (amountError || !Number.isFinite(realAmount) || realAmount <= 0) {
        throw new Error('Não foi possível confirmar o total do pedido. Tente novamente.');
      }

      dismissToast(toastId);
      setCardFormAmount(realAmount);
      setPendingOrderId(orderId);
      setShowMpForm(true);
      sessionStorage.setItem('mp_pending_order_id', String(orderId));

    } catch (e: any) {
      dismissToast(toastId);
      showError(e?.message || "Erro ao preparar pagamento.");
    }
  };

  const handleMpCardSubmit = useCallback(async (cardBrickResult: any) => {
    if (!isCreditCardEnabled || paymentNeedsReview) {
      throw new Error('Pagamento indisponível. Confira o pedido antes de tentar novamente.');
    }
    if (!pendingOrderIdRef.current) throw new Error('Pedido não encontrado. Confira o pedido antes de tentar novamente.');

    const currentOrderId = pendingOrderIdRef.current;

    try {
      const { data: orderCheck, error: orderCheckError } = await supabase
        .from('orders')
        .select('status, total_price')
        .eq('id', currentOrderId)
        .single();

      if (orderCheckError || !orderCheck) {
        throw new Error('Pedido não encontrado.');
      }

      if (orderCheck.status === 'Cancelado') {
        throw new Error('Este pedido foi cancelado. Confira seu pagamento antes de criar outro pedido.');
      }

      const finalTotal = Number(orderCheck.total_price || 0);
      if (!finalTotal || finalTotal <= 0) throw new Error('Total do pedido inválido.');

      const formData = getValues();
      const cleanCpf = formData.cpf_cnpj.replace(/\D/g, '');

      // Monta o payload garantindo que transaction_amount e external_reference
      // sempre sobrescrevam qualquer valor que o Brick possa ter enviado
      const payBody: Record<string, unknown> = {
        // Campos do Brick
        token: cardBrickResult?.token || cardBrickResult?.cardToken,
        cardToken: cardBrickResult?.token || cardBrickResult?.cardToken,
        payment_method_id: cardBrickResult?.payment_method_id,
        installments: cardBrickResult?.installments,
        issuer_id: cardBrickResult?.issuer_id,
        // Referência e valor — sempre do banco (fonte da verdade)
        external_reference: String(currentOrderId),
        order_id: currentOrderId,
        transaction_amount: Number(finalTotal),
        amount: Number(finalTotal),
        payer: {
          email: formData.email,
          identification: {
            type: cleanCpf.length > 11 ? 'CNPJ' : 'CPF',
            number: cleanCpf,
          },
          first_name: formData.first_name,
          last_name: formData.last_name,
        },
      };

      const { data: mpData, error: mpError } = await supabase.functions.invoke('process-mercadopago-payment', {
        body: payBody,
      });

      const result = mpData as any;

      if (mpError) {
        setPaymentNeedsReview(true);
        throw new Error('Não foi possível confirmar o pagamento. Verifique o pedido antes de tentar novamente.');
      }
      if (!result?.success && result?.status !== 'rejected') setPaymentNeedsReview(true);
      if (['pending', 'in_process'].includes(result?.status)) {
        clearLocalCart();
        sessionStorage.removeItem('mp_pending_order_id');
        sessionStorage.removeItem('selected_delivery_address');
        setShowMpForm(false);
        toast.info('Pagamento em análise. Aguarde a confirmação e não faça um novo pagamento.');
        safeNavigate(`/confirmacao-pedido/${currentOrderId}`);
        return;
      }
      if (!result?.success) throw new Error(result?.error || 'Pagamento não aprovado.');

      clearLocalCart();
      sessionStorage.removeItem('mp_pending_order_id');
      sessionStorage.removeItem('selected_delivery_address');
      showSuccess('Pagamento aprovado! 🎉');

      safeNavigate(`/confirmacao-pedido/${currentOrderId}`);
    } catch (e: any) {
      showError(e?.message || "Não foi possível confirmar o pagamento. Confira o pedido antes de tentar novamente.");
      throw e;
    }
  }, [getValues, safeNavigate, isCreditCardEnabled, paymentNeedsReview]);

  const onSubmit = async (data: CheckoutFormData) => {
    if (!isMountedRef.current) return;
    if (!isShippingAvailable && !isFreeShippingApplied) {
      showError(shippingErrorMessage || 'Não conseguimos calcular o frete para esse endereço. Confira o bairro e a cidade ou fale com a gente para ajudar você.');
      return;
    }
    const fieldsToValidateOnSubmit: (keyof CheckoutFormData)[] = selectedDeliveryAddress
      ? ['email', 'first_name', 'last_name', 'phone', 'cpf_cnpj', 'recipient_type', 'recipient_name']
      : ['email', 'first_name', 'last_name', 'phone', 'cpf_cnpj', 'cep', 'street', 'number', 'neighborhood', 'city', 'state', 'recipient_type', 'recipient_name'];
    const formValid = await trigger(fieldsToValidateOnSubmit);
    if (!formValid) {
      showError('Confira os campos obrigatórios marcados com * antes de finalizar o pedido.');
      return;
    }
    if (data.payment_method === 'pix') {
      setIsSubmitting(true);
      await handlePixPayment(data);
      if (isMountedRef.current) setIsSubmitting(false);
    } else {
      setIsSubmitting(true);
      await handlePrepareCardPayment(data);
      if (isMountedRef.current) setIsSubmitting(false);
    }
  };

  const proceedWithCardPayment = useCallback(async () => {
    const formValues = getValues();
    // Se há endereço do modal, monta o objeto completo manualmente
    // para não depender dos campos de endereço do form (que podem estar vazios)
    const addr = selectedDeliveryAddress;
    const data: CheckoutFormData = addr
      ? {
          ...formValues,
          payment_method: 'mercadopago',
          cep: addr.cep || formValues.cep || '',
          street: addr.street,
          number: addr.number,
          complement: addr.complement || '',
          neighborhood: addr.neighborhood,
          city: addr.city,
          state: addr.state,
        }
      : { ...formValues, payment_method: 'mercadopago' };
    setIsSubmitting(true);
    await handlePrepareCardPayment(data);
    if (isMountedRef.current) setIsSubmitting(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getValues, selectedDeliveryAddress, handlePrepareCardPayment]);

  const handleCardButtonClick = () => {
    if (selectedCoupon !== null || coupons.length === 0 || !tierName) {
      proceedWithCardPayment();
      return;
    }
    setShowCouponReminderModal(true);
  };

  const handleApplyCouponFromModal = () => {
    setShowCouponReminderModal(false);
    setTimeout(() => {
      couponSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (couponSectionRef.current) {
        couponSectionRef.current.classList.add('ring-2', 'ring-sky-400', 'ring-offset-2', 'rounded-2xl');
        setTimeout(() => {
          couponSectionRef.current?.classList.remove('ring-2', 'ring-sky-400', 'ring-offset-2', 'rounded-2xl');
        }, 2500);
      }
    }, 150);
  };

  const handleContinueWithoutCoupon = () => {
    setShowCouponReminderModal(false);
    proceedWithCardPayment();
  };

  // Bloco: doação solidária (card-botão que abre o modal)
  const DonationBlock = () => (
    <button
      type="button"
      onClick={() => setIsDonationModalOpen(true)}
      className="w-full text-left rounded-2xl border border-rose-200 bg-rose-50 hover:bg-rose-100 transition-colors p-4 flex items-center gap-4 group"
    >
      <div className="p-2.5 bg-rose-100 group-hover:bg-rose-200 rounded-xl shrink-0 transition-colors">
        <Gift className="h-5 w-5 text-rose-500" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[10px] font-black uppercase tracking-widest text-rose-600 mb-0.5">Doação Solidária</p>
        {donationAmount > 0 ? (
          <p className="text-sm font-black text-rose-700">
            R$ {donationAmount.toFixed(2).replace('.', ',')} selecionado ✓
          </p>
        ) : (
          <p className="text-xs text-rose-500 font-medium">Contribua com R$ 2, R$ 5 ou R$ 10</p>
        )}
      </div>
      <ChevronRight className="h-4 w-4 text-rose-400 group-hover:text-rose-600 shrink-0 transition-colors" />
    </button>
  );

  // Bloco: formulário de endereço
  const AddressFormBlock = () => {
    // ── Quando há endereço selecionado no modal: mostra só o card compacto ──
    if (selectedDeliveryAddress) {
      return (
        <Card className="bg-white border-stone-200 shadow-xl rounded-[2rem] overflow-hidden">
          <CardHeader className="bg-stone-50 border-b border-stone-100 p-6 md:p-8">
            <div className="flex items-center space-x-4">
              <div className="p-3 bg-sky-100 rounded-2xl"><MapPin className="h-6 w-6 text-sky-600" /></div>
              <CardTitle className="font-black text-xl md:text-2xl uppercase tracking-tighter italic">Dados de Entrega.</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="p-5 md:p-8 space-y-4">
            <div className="rounded-2xl border-2 border-sky-400 bg-sky-50 p-5 flex items-start gap-4">
              <div className="p-2.5 bg-sky-100 rounded-xl shrink-0">
                <MapPin className="h-5 w-5 text-sky-600" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-sky-600 mb-1.5">
                  📍 Entregando em
                  {selectedDeliveryAddress.label && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-200 text-sky-800 text-[9px]">
                      {selectedDeliveryAddress.label}
                    </span>
                  )}
                </p>
                <p className="text-sm font-black text-slate-800 leading-snug">
                  {selectedDeliveryAddress.street}, {selectedDeliveryAddress.number}
                  {selectedDeliveryAddress.complement ? `, ${selectedDeliveryAddress.complement}` : ''}
                </p>
                <p className="text-xs text-slate-500 font-medium mt-1">
                  {selectedDeliveryAddress.neighborhood} — {selectedDeliveryAddress.city}, {selectedDeliveryAddress.state}
                  {selectedDeliveryAddress.cep ? ` · CEP ${maskCep(selectedDeliveryAddress.cep)}` : ''}
                </p>
                {selectedDeliveryAddress.recipientType && (
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    👤 Vai receber: <span className="font-bold text-slate-700">
                      {selectedDeliveryAddress.recipientType === 'self' ? 'Eu mesmo' : selectedDeliveryAddress.recipientName}
                    </span>
                  </p>
                )}
                {isTransportadoraAddress && (
                  <span className="inline-block mt-1.5 px-2 py-0.5 rounded-md bg-amber-100 text-amber-700 text-[10px] font-black uppercase tracking-widest">
                    Transportadora
                  </span>
                )}
                {/* Frete */}
                <div className="mt-3 pt-3 border-t border-sky-200">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Frete</p>
                  <p className="text-sm font-bold text-slate-700 mt-0.5">
                    {isFreeShippingApplied
                      ? <span className="text-emerald-600">Frete grátis ✓</span>
                      : isCheckingShipping
                        ? <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Calculando...</span>
                        : shippingCost > 0
                          ? `R$ ${shippingCost.toFixed(2).replace('.', ',')}`
                          : shippingErrorMessage
                            ? <span className="text-amber-600 text-xs">{shippingErrorMessage}</span>
                            : 'Calculando...'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddressModalOpen(true)}
                className="text-[10px] font-black uppercase tracking-widest text-sky-500 hover:text-sky-700 shrink-0 transition-colors border border-sky-300 rounded-lg px-2.5 py-1.5 hover:bg-sky-100"
              >
                Alterar
              </button>
            </div>

            {/* Banner frete grátis dentro do card de entrega */}
            <FreeShippingBanner
              subtotal={subtotal}
              discount={discount}
              baseShippingCost={baseShippingCostRef.current}
              isFreeShippingByBenefitOrCoupon={
                selectedBenefits.some(b => b.toLowerCase().includes('frete grátis')) ||
                (selectedCoupon?.name?.toLowerCase().includes('frete') ?? false)
              }
            />
          </CardContent>
        </Card>
      );
    }

    // ── Sem endereço do modal: mostra o formulário completo ──────────────────
    return (
    <Card className="bg-white border-stone-200 shadow-xl rounded-[2rem] overflow-hidden">
      <CardHeader className="bg-stone-50 border-b border-stone-100 p-6 md:p-8">
        <div className="flex items-center space-x-4">
          <div className="p-3 bg-sky-100 rounded-2xl"><MapPin className="h-6 w-6 text-sky-600" /></div>
          <CardTitle className="font-black text-xl md:text-2xl uppercase tracking-tighter italic">Dados de Entrega.</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="p-5 md:p-8 space-y-4 md:space-y-6">
        {/* Aviso: dados pessoais bloqueados */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
          <Lock className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-black uppercase tracking-widest text-amber-700 mb-1">
              Dados cadastrais bloqueados
            </p>
            <p className="text-[11px] text-amber-800 font-medium leading-snug mb-3">
              Por segurança, seus dados pessoais e endereço não podem ser alterados aqui. Se precisar atualizar, fale com nosso suporte.
            </p>
            <a
              href={SUPPORT_WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 h-9 px-4 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-[10px] font-black uppercase tracking-widest transition-colors active:scale-95"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Falar com o suporte
            </a>
          </div>
        </div>

        <div>
          <Label className="text-[10px] uppercase text-slate-500">E-mail <span className="text-red-500">*</span></Label>
          <Input
            {...register('email')}
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="seu@email.com"
            readOnly
            tabIndex={-1}
            className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
          />
          {errors.email && <p className="text-xs text-red-500 font-bold">{errors.email.message}</p>}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Nome <span className="text-red-500">*</span></Label>
            <Input
              {...register('first_name')}
              autoComplete="given-name"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.first_name && <p className="text-xs text-red-500 font-bold">{errors.first_name.message}</p>}
          </div>
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Sobrenome <span className="text-red-500">*</span></Label>
            <Input
              {...register('last_name')}
              autoComplete="family-name"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.last_name && <p className="text-xs text-red-500 font-bold">{errors.last_name.message}</p>}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Telefone <span className="text-red-500">*</span></Label>
            <Input
              {...register('phone')}
              inputMode="tel"
              autoComplete="tel"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.phone && <p className="text-xs text-red-500 font-bold">{errors.phone.message}</p>}
          </div>
          <div>
            <Label className="text-[10px] uppercase text-slate-500">CPF/CNPJ <span className="text-red-500">*</span></Label>
            <Input
              {...register('cpf_cnpj')}
              inputMode="numeric"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.cpf_cnpj && <p className="text-xs text-red-500 font-bold">{errors.cpf_cnpj.message}</p>}
          </div>
        </div>
        <div>
          <Label className="text-[10px] uppercase text-slate-400">CEP <span className="text-red-500">*</span></Label>
          <div className="flex gap-2">
            <Input
              {...register('cep')}
              inputMode="numeric"
              autoComplete="postal-code"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            <Button
              type="button"
              size="icon"
              disabled
              tabIndex={-1}
              className="bg-stone-200 text-slate-400 hover:bg-stone-200 h-10 w-12 shrink-0 cursor-not-allowed"
            >
              <Search className="h-4 w-4" />
            </Button>
          </div>
          {errors.cep && <p className="text-xs text-red-500 font-bold">{errors.cep.message}</p>}
        </div>
        <div className="grid grid-cols-3 gap-3 md:gap-4">
          <div className="col-span-2">
            <Label className="text-[10px] uppercase text-slate-500">Rua <span className="text-red-500">*</span></Label>
            <Input
              {...register('street')}
              autoComplete="street-address"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.street && <p className="text-xs text-red-500 font-bold">{errors.street.message}</p>}
          </div>
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Número <span className="text-red-500">*</span></Label>
            <Input
              {...register('number')}
              inputMode="numeric"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.number && <p className="text-xs text-red-500 font-bold">{errors.number.message}</p>}
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Bairro <span className="text-red-500">*</span></Label>
            <Input
              {...register('neighborhood')}
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.neighborhood && <p className="text-xs text-red-500 font-bold">{errors.neighborhood.message}</p>}
          </div>
          <div>
            <Label className="text-[10px] uppercase text-slate-500">Cidade <span className="text-red-500">*</span></Label>
            <Input
              {...register('city')}
              autoComplete="address-level2"
              readOnly
              tabIndex={-1}
              className="text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {errors.city && <p className="text-xs text-red-500 font-bold">{errors.city.message}</p>}
          </div>
        </div>
        <div>
          <Label className="text-[10px] uppercase text-slate-500">Estado (sigla) <span className="text-red-500">*</span></Label>
          <Input
            {...register('state')}
            placeholder="Ex: SC"
            maxLength={2}
            readOnly
            tabIndex={-1}
            autoComplete="address-level1"
            className="uppercase text-base md:text-sm bg-stone-100 text-slate-500 cursor-not-allowed focus-visible:ring-0 focus-visible:ring-offset-0"
          />
          {errors.state && <p className="text-xs text-red-500 font-bold">{errors.state.message}</p>}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Frete</p>
              <p className="text-sm font-medium text-slate-600">
                {isFreeShippingApplied
                  ? 'Frete grátis aplicado'
                  : isCheckingShipping
                    ? 'Calculando frete...'
                    : shippingCost > 0
                      ? `R$ ${shippingCost.toFixed(2).replace('.', ',')}`
                      : shippingErrorMessage
                        ? 'Indisponível para este endereço'
                        : 'Aguardando validação do endereço'}
              </p>
            </div>
            {isFreeShippingApplied && <span className="text-xs font-black uppercase tracking-widest text-emerald-600">Grátis</span>}
          </div>
          {shippingErrorMessage && !isFreeShippingApplied && !isCheckingShipping && (
            <Alert className="mt-4 border-amber-200 bg-amber-50">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <AlertTitle className="text-sm font-black uppercase text-amber-800">Frete não disponível</AlertTitle>
              <AlertDescription className="text-sm text-amber-700">
                {shippingErrorMessage}
              </AlertDescription>
            </Alert>
          )}
        </div>

        {/* Banner frete grátis dentro do card de entrega */}
        <FreeShippingBanner
          subtotal={subtotal}
          discount={discount}
          baseShippingCost={baseShippingCostRef.current}
          isFreeShippingByBenefitOrCoupon={
            selectedBenefits.some(b => b.toLowerCase().includes('frete grátis')) ||
            (selectedCoupon?.name?.toLowerCase().includes('frete') ?? false)
          }
        />
      </CardContent>
    </Card>
    );
  };

  // Bloco: benefícios do clube — temporariamente oculto (seção removida da UI, lógica preservada)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const BenefitsBlock = () => null;
  const _BenefitsBlockContent = () => (
    <div className="hidden">
      {tierBenefits.length > 0 && (
        <div className="bg-slate-950 border border-white/10 rounded-2xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/5">
            <div className="flex items-center gap-2">
              <Crown className="h-3.5 w-3.5 text-sky-400 shrink-0" />
              <span className="font-black text-xs uppercase tracking-widest text-white">Privilégios {tierName}</span>
            </div>
            <span className="text-[8px] font-black text-sky-500/70 uppercase tracking-widest">Clube DK</span>
          </div>

          <div className="p-3 grid grid-cols-1 gap-1.5">
            {tierBenefits.map(benefit => {
              const selectable = isSelectableBenefit(benefit);
              const info = getBenefitInfo(benefit);
              const isUsed = info.status === 'used';
              const isSelected = selectedBenefits.includes(benefit);
              const Icon = getBenefitIcon(benefit);

              if (selectable) {
                return (
                  <label
                    key={benefit}
                    htmlFor={benefit}
                    className={cn(
                      "flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all duration-200",
                      isUsed
                        ? "opacity-35 border-white/5 bg-white/[0.02] cursor-not-allowed"
                        : isSelected
                          ? "border-sky-500/40 bg-sky-500/10 cursor-pointer"
                          : "border-white/8 bg-white/[0.03] hover:bg-white/[0.06] hover:border-sky-500/20 cursor-pointer"
                    )}
                  >
                    <div className={cn(
                      "w-7 h-7 rounded-lg flex items-center justify-center shrink-0",
                      isUsed ? "bg-white/5" : isSelected ? "bg-sky-500/20" : "bg-white/5"
                    )}>
                      <Icon className={cn("h-3.5 w-3.5", isUsed ? "text-slate-600" : isSelected ? "text-sky-400" : "text-slate-400")} />
                    </div>

                    <span className={cn(
                      "text-[11px] font-black uppercase tracking-tight flex-1 leading-none",
                      isUsed ? "text-slate-600" : isSelected ? "text-sky-300" : "text-slate-300"
                    )}>
                      {benefit}
                    </span>

                    <span className={cn("text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border shrink-0", info.color)}>
                      {info.label}
                    </span>

                    <Checkbox
                      id={benefit}
                      checked={isSelected}
                      disabled={isUsed}
                      onCheckedChange={(checked) => {
                        setSelectedBenefits(prev => checked ? [...prev, benefit] : prev.filter(b => b !== benefit));
                      }}
                      className="h-4 w-4 shrink-0 border-white/20 data-[state=checked]:bg-sky-500 data-[state=checked]:border-sky-500"
                    />
                  </label>
                );
              }

              return (
                <div key={benefit} className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-white/5 bg-white/[0.02]">
                  <div className="w-7 h-7 rounded-lg bg-emerald-500/10 flex items-center justify-center shrink-0">
                    <Icon className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <span className="text-[11px] font-bold text-slate-300 uppercase tracking-tight leading-none flex-1">{benefit}</span>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500/60 shrink-0" />
                </div>
              );
            })}
          </div>

          <p className="text-[8px] text-slate-700 font-medium uppercase tracking-widest text-center pb-2.5">
            Benefícios do seu nível de fidelidade
          </p>
        </div>
      )}
    </div>
  );

  // Bloco: resumo + pagamento
  const SummaryAndPaymentBlock = () => (
    <Card className="bg-white border-stone-200 shadow-xl rounded-[2rem] overflow-hidden">
      <CardHeader className="bg-stone-50 p-6 md:p-8">
        <CardTitle className="font-black text-xl md:text-2xl uppercase tracking-tighter italic">Resumo do Pedido.</CardTitle>
      </CardHeader>
      <CardContent className="p-5 md:p-8 space-y-6">
        <div className="space-y-3 max-h-[200px] overflow-y-auto pr-2 custom-scrollbar">
          {items.map(i => (
            <div key={i.id} className="flex items-center justify-between bg-stone-50 p-3 rounded-xl border border-stone-100">
              <div className="flex items-center gap-3">
                <ProductImage src={i.image_url} alt={i.name} className="h-12 w-12 object-cover rounded-lg" />
                <div>
                  <p className="font-black text-[10px] uppercase">{i.name}</p>
                  {i.variant_label && (
                    <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-[9px] font-black uppercase tracking-wide">
                      🏷 {i.variant_label}
                    </span>
                  )}
                  <p className="text-[9px] text-slate-400 font-bold mt-1">QTD: {i.quantity}</p>
                </div>
              </div>
              <p className="font-black text-sky-600 text-sm">R$ {(getItemPrice(i) * i.quantity).toFixed(2)}</p>
            </div>
          ))}
        </div>

        <div ref={couponSectionRef} className="space-y-2 transition-all duration-300">
          <Label className="text-[10px] uppercase text-slate-400">Cupom</Label>
          <Select onValueChange={handleCouponChange} value={selectedCoupon?.user_coupon_id.toString() || 'none'}>
            <SelectTrigger className="rounded-xl h-12"><SelectValue placeholder="Aplicar cupom" /></SelectTrigger>
            <SelectContent>
              {coupons.map(c => {
                const daysLeft = differenceInDays(new Date(c.expires_at), new Date());
                const validityLabel = `Válido até ${new Date(c.expires_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
                const daysText = daysLeft <= 0 ? 'Expirado' : `expira em ${daysLeft} ${daysLeft === 1 ? 'dia' : 'dias'}`;
                return (
                  <SelectItem key={c.user_coupon_id} value={c.user_coupon_id.toString()}>
                    <div className="flex flex-col items-start">
                      <span className="font-medium">{c.name}</span>
                      <span className="text-[10px] text-slate-500">{validityLabel} ({daysText})</span>
                    </div>
                  </SelectItem>
                );
              })}
              <SelectItem value="none">Nenhum</SelectItem>
            </SelectContent>
          </Select>

          <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mt-2">
            <span className="text-amber-500 text-base leading-none mt-0.5">⚠️</span>
            <p className="text-[11px] text-amber-700 font-medium leading-snug">
              O valor mínimo de compra é calculado sobre os <span className="font-black">produtos</span>, não incluindo o valor do frete.
            </p>
          </div>
        </div>

        <div className="space-y-3 bg-stone-50 p-5 md:p-6 rounded-2xl border border-stone-100">
          <div className="flex justify-between text-[10px] font-bold uppercase text-slate-500"><span>Subtotal</span><span>R$ {subtotal.toFixed(2)}</span></div>
          {selectedCoupon && <div className="flex justify-between text-[10px] font-bold uppercase text-green-600"><span>Desconto</span><span>- R$ {discount.toFixed(2)}</span></div>}
          <div className="flex justify-between text-[10px] font-bold uppercase text-slate-500"><span>Frete</span><span className={isFreeShippingApplied ? "text-green-600" : ""}>{isFreeShippingApplied ? "GRÁTIS" : `R$ ${shippingCost.toFixed(2)}`}</span></div>
          {donationAmount > 0 && <div className="flex justify-between text-[10px] font-bold uppercase text-rose-600"><span>Doação</span><span>+ R$ {donationAmount.toFixed(2)}</span></div>}
          <Separator />
          <div className="flex justify-between font-black text-2xl md:text-3xl italic uppercase tracking-tighter"><span>Total</span><span className="text-sky-600">R$ {total.toFixed(2).replace('.', ',')}</span></div>
        </div>

        <div className="space-y-3">
          <Label className="text-[10px] uppercase text-slate-400">Método de Pagamento</Label>
          {!isAddressComplete && (
            <Alert variant="destructive" className="bg-red-50 border-red-100 text-red-700">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle className="font-bold">Endereço Incompleto</AlertTitle>
              <AlertDescription className="text-xs">Preencha todos os seus dados de entrega para liberar as opções de pagamento.</AlertDescription>
            </Alert>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Button
              type="button"
              onClick={() => setValue('payment_method', 'mercadopago')}
              disabled={!isCreditCardEnabled || !isAddressComplete}
              className={cn("h-16 flex-col gap-1 rounded-xl border disabled:opacity-70", paymentMethod === 'mercadopago' ? "bg-sky-500 text-white border-sky-400" : "bg-stone-50 text-slate-500")}
            >
              <CreditCard className="h-4 w-4" />
              <span className="text-[9px] uppercase font-black">Cartão</span>
              <span className="text-[9px] font-bold">{isCreditCardEnabled ? 'Mercado Pago · até 12x' : 'Indisponível'}</span>
            </Button>
            <Button
              type="button"
              onClick={() => setValue('payment_method', 'pix')}
              disabled={!isAddressComplete}
              className={cn("h-16 flex-col gap-1 rounded-xl border", paymentMethod === 'pix' ? "bg-sky-500 text-white border-sky-400" : "bg-stone-50 text-slate-500")}
            >
              <MessageSquare className="h-4 w-4" />
              <span className="text-[9px] uppercase font-black">PIX WhatsApp</span>
            </Button>
          </div>

          {!isCreditCardEnabled && (
            <Alert className="border-amber-200 bg-amber-50 text-amber-800">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle className="text-sm font-bold">Cartão de crédito indisponível</AlertTitle>
              <AlertDescription className="text-xs">
                {isCardServiceEnabled
                  ? 'O pagamento com cartão depende de liberação da loja para sua conta. Finalize com Pix pelo WhatsApp.'
                  : 'O pagamento com cartão está temporariamente em manutenção. Finalize seu pedido com Pix pelo WhatsApp.'}
              </AlertDescription>
            </Alert>
          )}
        </div>

        {/* Botões de submit — visíveis apenas no desktop */}
        <div className="hidden md:block space-y-3">
          {paymentMethod === 'pix' && (
            <Button type="submit" disabled={isSubmitting || isCheckingShipping || !isAddressComplete || (!isShippingAvailable && !isFreeShippingApplied)} className="w-full h-16 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest text-lg rounded-[1.5rem] shadow-xl transition-all active:scale-95">
              {isSubmitting ? <Loader2 className="animate-spin h-6 w-6" /> : isCheckingShipping ? <><Loader2 className="animate-spin h-5 w-5 mr-2" />Calculando frete...</> : "Finalizar com PIX"}
            </Button>
          )}
          {paymentMethod === 'mercadopago' && (
            <Button type="button" onClick={handleCardButtonClick} disabled={isSubmitting || isCheckingShipping || !isCreditCardEnabled || !isAddressComplete || (!isShippingAvailable && !isFreeShippingApplied)} className="w-full h-16 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest text-lg rounded-[1.5rem] shadow-xl transition-all active:scale-95">
              {isSubmitting ? <Loader2 className="animate-spin h-6 w-6" /> : isCheckingShipping ? <><Loader2 className="animate-spin h-5 w-5 mr-2" />Calculando frete...</> : "Inserir Dados do Cartão →"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );

  // ── Modal de endereço (reutilizado no checkout para "Alterar") ────────────
  const AddressModalForCheckout = () => (
    <DeliveryAddressModal
      isOpen={isAddressModalOpen}
      onOpenChange={setIsAddressModalOpen}
      onConfirm={handleAddressModalConfirm}
      isVip={isVip}
    />
  );

  // ── Modal de Doação Solidária ─────────────────────────────────────────────
  const DonationModal = () => (
    <Dialog open={isDonationModalOpen} onOpenChange={setIsDonationModalOpen}>
      <DialogContent className="sm:max-w-sm bg-white rounded-[2rem] shadow-2xl border-stone-200">
        <DialogHeader className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 border border-rose-100">
            <Gift className="h-7 w-7 text-rose-500" />
          </div>
          <DialogTitle className="font-black text-2xl uppercase tracking-tighter italic text-charcoal-gray">
            Doação Solidária 💝
          </DialogTitle>
          <DialogDescription className="text-slate-600 font-medium mt-1 text-sm">
            Contribua com um valor simbólico e ajude quem mais precisa. 100% do valor vai direto para a causa.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 grid grid-cols-3 gap-3">
          {[2, 5, 10].map(val => (
            <button
              key={val}
              type="button"
              onClick={() => setDonationAmount(prev => prev === val ? 0 : val)}
              className={cn(
                "flex flex-col items-center justify-center gap-1 h-20 rounded-2xl border-2 font-black transition-all active:scale-95",
                donationAmount === val
                  ? "border-rose-400 bg-rose-500 text-white shadow-lg"
                  : "border-stone-200 bg-stone-50 text-slate-700 hover:border-rose-300 hover:bg-rose-50"
              )}
            >
              <span className="text-lg">R$</span>
              <span className="text-2xl leading-none">{val}</span>
            </button>
          ))}
        </div>

        {donationAmount > 0 && (
          <p className="text-center text-xs text-rose-600 font-black uppercase tracking-widest mt-1">
            ✓ R$ {donationAmount.toFixed(2).replace('.', ',')} selecionado
          </p>
        )}

        <DialogFooter className="flex flex-col gap-2 mt-2 sm:flex-col">
          <Button
            type="button"
            onClick={() => setIsDonationModalOpen(false)}
            className="w-full h-12 bg-rose-500 hover:bg-rose-400 text-white font-black uppercase tracking-widest rounded-xl shadow-md"
          >
            {donationAmount > 0 ? 'Confirmar Doação ✓' : 'Fechar'}
          </Button>
          {donationAmount > 0 && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => { setDonationAmount(0); setIsDonationModalOpen(false); }}
              className="w-full h-10 text-slate-400 hover:text-slate-600 font-bold text-xs uppercase tracking-widest"
            >
              Remover doação
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  // ============================================================
  // TELA DO FORMULÁRIO MERCADO PAGO (cartão) — mobile e desktop
  // ============================================================
  if (showMpForm) {
    return (
      <div className="container mx-auto px-4 md:px-6 py-8 md:py-12 text-charcoal-gray max-w-xl">
        <div className="mb-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => safeNavigate(`/confirmacao-pedido/${pendingOrderId}`)}
            className="flex items-center gap-1.5 text-xs font-black uppercase tracking-widest text-slate-400 hover:text-slate-700 transition-colors"
          >
            <ChevronLeft className="h-4 w-4" /> Ver pedido
          </button>
        </div>
        {/* Resumo do pedido */}
        <div className="mb-4 bg-white border border-stone-200 rounded-2xl p-4 shadow-sm">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400 mb-3">Resumo do Pedido</p>
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm text-slate-600">
              <span>Subtotal</span>
              <span className="font-semibold">R$ {subtotal.toFixed(2)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-sm text-emerald-600">
                <span>Desconto</span>
                <span className="font-semibold">- R$ {discount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm text-slate-600">
              <span>Frete</span>
              {isFreeShippingApplied
                ? <span className="font-semibold text-emerald-600">Grátis</span>
                : <span className="font-semibold">R$ {shippingCost.toFixed(2)}</span>
              }
            </div>
            {donationAmount > 0 && (
              <div className="flex justify-between text-sm text-slate-600">
                <span>Doação</span>
                <span className="font-semibold">R$ {donationAmount.toFixed(2)}</span>
              </div>
            )}
            <div className="border-t border-stone-100 pt-2 mt-2 flex justify-between">
              <span className="font-black text-sm uppercase tracking-widest">Total</span>
              <span className="font-black text-base text-sky-600">R$ {(cardFormAmount > 0 ? cardFormAmount : total).toFixed(2)}</span>
            </div>
          </div>
        </div>
        <Card className="bg-white border-stone-200 shadow-xl rounded-[2rem] overflow-hidden">
          <CardHeader className="bg-stone-50 border-b border-stone-100 p-6">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-sky-100 rounded-xl"><CreditCard className="h-5 w-5 text-sky-600" /></div>
              <CardTitle className="font-black text-lg uppercase tracking-tighter italic">Dados do Cartão</CardTitle>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-2">
              Formulário seguro do Mercado Pago · Parcelamento em até 12x
            </p>
          </CardHeader>
          <CardContent className="p-5 md:p-8">
            {isCreditCardEnabled && mpPublicKey && !paymentNeedsReview ? (
              <MercadoPagoCardForm
                amount={cardFormAmount}
                publicKey={mpPublicKey}
                onSubmit={handleMpCardSubmit}
              />
            ) : (
              <Alert>
                <AlertTitle>Cartão indisponível</AlertTitle>
                <AlertDescription>Não faça outro pagamento se já enviou os dados. Confira o pedido antes de tentar novamente.</AlertDescription>
              </Alert>
            )}
            <Button type="button" variant="outline" className="w-full mt-4" onClick={() => safeNavigate(`/confirmacao-pedido/${pendingOrderId}`)}>
              Consultar este pedido
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ============================================================
  // LAYOUT MOBILE — Stepper em 2 etapas
  // ============================================================
  if (isMobile) {
    return (
      <div className="text-charcoal-gray pb-32">
        {/* Barra de progresso */}
        <div className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-stone-100 px-4 py-3">
          <MobileStepBar step={mobileStep} />
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="px-4 pt-4 space-y-4">
          {/* ── ETAPA 1: Dados de Entrega ── */}
          {mobileStep === 1 && (
            <>
              <AddressFormBlock />
              <DonationBlock />
              <BenefitsBlock />
            </>
          )}

          {/* ── ETAPA 2: Resumo + Pagamento ── */}
          {mobileStep === 2 && (
            <>
              {/* Mini-resumo do endereço (readonly) */}
              {isAddressComplete && (
                <div className="bg-sky-50 border border-sky-100 rounded-2xl p-4 flex items-start gap-3">
                  <MapPin className="h-4 w-4 text-sky-600 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] font-black uppercase text-sky-600 tracking-widest mb-1">Entregando em</p>
                    <p className="text-xs font-bold text-slate-700 truncate">
                      {getValues('street')}, {getValues('number')} — {getValues('neighborhood')}, {getValues('city')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setMobileStep(1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                    className="text-[9px] font-black uppercase text-sky-500 hover:text-sky-700 shrink-0"
                  >
                    Editar
                  </button>
                </div>
              )}

              <SummaryAndPaymentBlock />
            </>
          )}

          {/* ── STICKY FOOTER MOBILE ── */}
          <div className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-stone-200 px-4 py-3 shadow-2xl">
            {mobileStep === 1 ? (
              <Button
                type="button"
                onClick={handleMobileNextStep}
                className="w-full h-14 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest text-base rounded-2xl shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                Continuar <ChevronRight className="h-5 w-5" />
              </Button>
            ) : (
              <div className="space-y-2">
                {paymentMethod === 'pix' && (
                  <Button
                    type="submit"
                    disabled={isSubmitting || isCheckingShipping || !isAddressComplete || (!isShippingAvailable && !isFreeShippingApplied)}
                    className="w-full h-14 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest text-base rounded-2xl shadow-lg transition-all active:scale-95"
                  >
                    {isSubmitting ? <Loader2 className="animate-spin h-5 w-5" /> : isCheckingShipping ? <><Loader2 className="animate-spin h-5 w-5 mr-2" />Calculando frete...</> : "Finalizar com PIX"}
                  </Button>
                )}
                {paymentMethod === 'mercadopago' && (
                  <Button
                    type="button"
                    onClick={handleCardButtonClick}
                    disabled={isSubmitting || isCheckingShipping || !isCreditCardEnabled || !isAddressComplete || (!isShippingAvailable && !isFreeShippingApplied)}
                    className="w-full h-14 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest text-base rounded-2xl shadow-lg transition-all active:scale-95"
                  >
                    {isSubmitting ? <Loader2 className="animate-spin h-5 w-5" /> : isCheckingShipping ? <><Loader2 className="animate-spin h-5 w-5 mr-2" />Calculando frete...</> : "Inserir Dados do Cartão →"}
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => { setMobileStep(1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  className="w-full flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-slate-600 py-1 transition-colors"
                >
                  <ChevronLeft className="h-3 w-3" /> Voltar para entrega
                </button>
              </div>
            )}
          </div>
        </form>

        {/* Modal de lembrete de cupom */}
        <Dialog open={showCouponReminderModal} onOpenChange={setShowCouponReminderModal}>
          <DialogContent className="sm:max-w-md bg-white rounded-[2rem] shadow-2xl border-stone-200">
            <DialogHeader className="text-center">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 border border-sky-100">
                <Gift className="h-7 w-7 text-sky-500" />
              </div>
              <DialogTitle className="font-black text-2xl uppercase tracking-tighter italic text-charcoal-gray">
                Você tem cupons! 🎟️
              </DialogTitle>
              <DialogDescription className="text-slate-600 font-medium mt-1">
                Você tem <span className="font-black text-sky-600">{coupons.length} cupom{coupons.length > 1 ? 'ns' : ''}</span> do clube disponível{coupons.length > 1 ? 'is' : ''}. Deseja aplicar um desconto antes de pagar?
              </DialogDescription>
            </DialogHeader>

            <div className="mt-2 space-y-2 max-h-40 overflow-y-auto">
              {coupons.map(c => (
                <div key={c.user_coupon_id} className="flex items-center justify-between bg-sky-50 border border-sky-100 rounded-xl px-4 py-3">
                  <span className="text-xs font-black uppercase tracking-tight text-slate-700">{c.name}</span>
                  <span className="text-sm font-black text-sky-600">-R$ {c.discount_value.toFixed(2).replace('.', ',')}</span>
                </div>
              ))}
            </div>

            <DialogFooter className="flex flex-col gap-2 mt-4 sm:flex-col">
              <Button
                onClick={handleApplyCouponFromModal}
                className="w-full h-12 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest rounded-xl shadow-md"
              >
                Aplicar Cupom
              </Button>
              <Button
                variant="outline"
                onClick={handleContinueWithoutCoupon}
                className="w-full h-12 font-bold text-slate-500 rounded-xl border-stone-200"
              >
                Continuar sem desconto
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AddressModalForCheckout />
        <DonationModal />
        <CouponsModal isOpen={isCouponsModalOpen} onOpenChange={setIsCouponsModalOpen} userPoints={userPoints} onRedemption={handleRedemption} />
      </div>
    );
  }

  // ============================================================
  // LAYOUT DESKTOP — 2 colunas
  // ============================================================
  return (
    <div className="container mx-auto px-4 md:px-6 py-4 md:py-10 text-charcoal-gray">
      <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 lg:grid-cols-2 lg:gap-16">
        <div className="space-y-4 md:space-y-12">
          <AddressFormBlock />
          <DonationBlock />
          <BenefitsBlock />
        </div>

        <div className="space-y-6 md:space-y-8 mt-6 lg:mt-0">
          <SummaryAndPaymentBlock />
        </div>
      </form>

      {/* Modal de lembrete de cupom */}
      <Dialog open={showCouponReminderModal} onOpenChange={setShowCouponReminderModal}>
        <DialogContent className="sm:max-w-md bg-white rounded-[2rem] shadow-2xl border-stone-200">
          <DialogHeader className="text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 border border-sky-100">
              <Gift className="h-7 w-7 text-sky-500" />
            </div>
            <DialogTitle className="font-black text-2xl uppercase tracking-tighter italic text-charcoal-gray">
              Você tem cupons! 🎟️
            </DialogTitle>
            <DialogDescription className="text-slate-600 font-medium mt-1">
              Você tem <span className="font-black text-sky-600">{coupons.length} cupom{coupons.length > 1 ? 'ns' : ''}</span> do clube disponível{coupons.length > 1 ? 'is' : ''}. Deseja aplicar um desconto antes de pagar?
            </DialogDescription>
          </DialogHeader>

          <div className="mt-2 space-y-2 max-h-40 overflow-y-auto">
            {coupons.map(c => (
              <div key={c.user_coupon_id} className="flex items-center justify-between bg-sky-50 border border-sky-100 rounded-xl px-4 py-3">
                <span className="text-xs font-black uppercase tracking-tight text-slate-700">{c.name}</span>
                <span className="text-sm font-black text-sky-600">-R$ {c.discount_value.toFixed(2).replace('.', ',')}</span>
              </div>
            ))}
          </div>

          <DialogFooter className="flex flex-col gap-2 mt-4 sm:flex-col">
            <Button
              onClick={handleApplyCouponFromModal}
              className="w-full h-12 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-widest rounded-xl shadow-md"
            >
              Aplicar Cupom
            </Button>
            <Button
              variant="outline"
              onClick={handleContinueWithoutCoupon}
              className="w-full h-12 font-bold text-slate-500 rounded-xl border-stone-200"
            >
              Continuar sem desconto
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AddressModalForCheckout />
      <DonationModal />
      <CouponsModal isOpen={isCouponsModalOpen} onOpenChange={setIsCouponsModalOpen} userPoints={userPoints} onRedemption={handleRedemption} />
    </div>
  );
};

export default CheckoutPage;