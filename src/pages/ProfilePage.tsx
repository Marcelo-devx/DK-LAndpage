import { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { supabase } from '@/integrations/supabase/client';
import { getSessionOrUser } from '@/lib/auth';
import { useNavigate, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { showError, showSuccess, showLoading, dismissToast } from '@/utils/toast';
import { Loader2, Search, User, MapPin, Star, Truck, AlertCircle } from 'lucide-react';
import { maskCep, maskPhone, maskCpfCnpj } from '@/utils/masks';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import UserReviewsTab from '@/components/UserReviewsTab';
import { DatePicker } from '@/components/ui/DatePicker';
import { format } from 'date-fns';
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAuth } from '@/context/AuthContext';
import { isProfileComplete } from '@/lib/profileUtils';

const profileSchema = z.object({
  first_name: z.string().min(1, "Nome é obrigatório"),
  last_name: z.string().min(1, "Sobrenome é obrigatório"),
  date_of_birth: z.date({ required_error: "Data de nascimento é obrigatória." }),
  phone: z.string().min(14, "Telefone inválido").max(15, "Telefone inválido"),
  cpf_cnpj: z.string().min(11, "CPF/CNPJ inválido").max(18, "CPF/CNPJ inválido"),
  gender: z.string({ required_error: "Gênero é obrigatório" }).min(1, "Selecione um gênero"),
  cep: z.string().min(9, "CEP inválido"),
  street: z.string().min(1, "Rua é obrigatória"),
  number: z.string().min(1, "Número é obrigatório"),
  neighborhood: z.string().min(1, "Bairro é obrigatório"),
  city: z.string().min(1, "Cidade é obrigatória"),
  state: z.string().min(2, "Estado inválido").max(2, "Use a sigla do estado (ex: SC)"),
  complement: z.string().optional(),
});

type ProfileFormData = z.infer<typeof profileSchema>;

const ProfilePage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAdmin, isGerenteGeral } = useAuth();

  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isFetchingCep, setIsFetchingCep] = useState(false);
  const [birthDateLocked, setBirthDateLocked] = useState(false);
  const [deliveryType, setDeliveryType] = useState<'local' | 'correios' | null>(null);

  // New states for address edit permission
  const [canEditAddress, setCanEditAddress] = useState<boolean>(true);
  const [isCheckingPermission, setIsCheckingPermission] = useState<boolean>(false);
  // Exceção: cadastro incompleto (faltando telefone e/ou endereço) sempre pode ser editado,
  // mesmo que o usuário ainda não tenha 3 pedidos pagos e entregues. Isso evita que a trava
  // de edição de endereço impeça o cliente de completar o cadastro para continuar comprando.
  const [profileIncomplete, setProfileIncomplete] = useState<boolean>(false);

  // Permissão efetiva de edição do endereço, já considerando a exceção de cadastro incompleto
  const addressEditAllowed = isAdmin || canEditAddress || profileIncomplete;

  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
  });

  // Function to check permission server-side via RPC
  const checkAddressEditPermission = async (userId: string) => {
    try {
      if (!userId) return true;
      // Admins always allowed on client side as well
      if (isAdmin) {
        setCanEditAddress(true);
        return true;
      }
      setIsCheckingPermission(true);
      const { data, error } = await supabase.rpc('can_edit_address', { user_id_param: userId });
      if (error) {
        console.error('[ProfilePage] can_edit_address RPC error:', error);
        // Em caso de erro, manter edição habilitada para não bloquear usuário indevidamente
        setCanEditAddress(true);
        return true;
      }
      // RPC may return boolean or [{ can_edit_address: true }] depending on DB; normalize
      let allowed = false as boolean;
      if (typeof data === 'boolean') allowed = data as boolean;
      else if (Array.isArray(data) && data.length === 1 && typeof data[0] === 'boolean') allowed = data[0];
      else if (Array.isArray(data) && data.length === 1 && typeof data[0]?.can_edit_address === 'boolean') allowed = data[0].can_edit_address;
      else if (data && typeof data?.can_edit_address === 'boolean') allowed = data.can_edit_address;
      else {
        // Fallback: if RPC returned unexpected, allow edit to avoid locking users
        allowed = true;
      }
      setCanEditAddress(Boolean(allowed));
      return allowed;
    } catch (e) {
      console.error('[ProfilePage] checkAddressEditPermission error:', e);
      setCanEditAddress(true);
      return true;
    } finally {
      setIsCheckingPermission(false);
    }
  };

  const handleCepLookup = async () => {
    const cup = getValues('cep');
    const cleanedCep = cup.replace(/\D/g, '');
    if (cleanedCep.length !== 8) {
      showError("Por favor, insira um CEP válido com 8 dígitos.");
      return;
    }
    setIsFetchingCep(true);
    setDeliveryType(null);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cleanedCep}/json/`);
      if (!res.ok) {
        showError('Erro ao buscar CEP. Tente novamente.');
        setValue('street', ''); setValue('neighborhood', ''); setValue('city', ''); setValue('state', '');
        return;
      }
      const data = await res.json();
      if (data.erro) {
        showError('CEP não encontrado. Verifique e tente novamente.');
        setValue('street', ''); setValue('neighborhood', ''); setValue('city', ''); setValue('state', '');
        return;
      }
      setValue('street', data.logradouro || '');
      setValue('neighborhood', data.bairro || '');
      setValue('city', data.localidade || '');
      setValue('state', data.uf || '');
      setDeliveryType('local');
    } catch (e) {
      showError("Ocorreu um erro inesperado ao buscar o CEP.");
    } finally {
      setIsFetchingCep(false);
    }
  };

  const searchParams = new URLSearchParams(location.search);
  const defaultTab = searchParams.get('tab') || 'profile';

  useEffect(() => {
    let isMounted = true;

    // Timeout de segurança para evitar loading infinito ao voltar de outra aba
    const timeoutId = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 5000);
    
    const fetchUserAndProfile = async () => {
      try {
        const { session, user } = await getSessionOrUser();
        if (!session && !user) {
          if (isMounted) navigate('/login');
          return;
        }
        
        const userId = session?.user.id || user?.id;
        if (isMounted && userId) setUser({ id: userId, email: session?.user.email || user?.email });

        if (!userId) return;

        const { data: profileData, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
        if (error) {
          console.error("Erro ao buscar perfil:", error);
        } else if (profileData && isMounted) {
          setBirthDateLocked(Boolean(profileData.birth_date_locked));
          const initialFormValues = {
            first_name: profileData.first_name || '',
            last_name: profileData.last_name || '',
            date_of_birth: profileData.date_of_birth ? new Date(`${profileData.date_of_birth}T00:00:00`) : new Date(),
            phone: profileData.phone ? maskPhone(profileData.phone) : '',
            cpf_cnpj: profileData.cpf_cnpj ? maskCpfCnpj(profileData.cpf_cnpj) : '',
            gender: profileData.gender || '',
            cep: profileData.cep ? maskCep(profileData.cep) : '',
            street: profileData.street || '',
            number: profileData.number || '',
            neighborhood: profileData.neighborhood || '',
            city: profileData.city || '',
            state: profileData.state || '',
            complement: profileData.complement || '',
          };
          Object.keys(initialFormValues).forEach((key) => {
            setValue(key as keyof ProfileFormData, initialFormValues[key as keyof ProfileFormData]);
          });

          setProfileIncomplete(!isProfileComplete(profileData));

          // After loading profile, check address edit permission
          try {
            await checkAddressEditPermission(userId);
          } catch (err) {
            console.error('[ProfilePage] checkAddressEditPermission after profile load failed', err);
          }
        }
      } catch (e) {
        console.error('[ProfilePage] fetchUserAndProfile error:', e);
      } finally {
        clearTimeout(timeoutId);
        if (isMounted) setLoading(false);
      }
    };
    
    fetchUserAndProfile();
    
    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
    };
  }, [navigate, setValue]);

  const onAttemptSubmit = async (data: ProfileFormData) => {
    if (!user) return;

    // Double-check permission before saving (server-side), exceto quando o cadastro
    // ainda está incompleto — nesse caso o usuário precisa poder salvar para liberar a compra.
    if (!isAdmin && !profileIncomplete) {
      try {
        const allowed = await checkAddressEditPermission(user.id);
        if (!allowed) {
          showError('Edição de endereço bloqueada: você possui 3 ou mais pedidos pagos e entregues. Entre em contato com o suporte para alterar o endereço.');
          return;
        }
      } catch (e) {
        console.error('[ProfilePage] permission check before submit failed', e);
        // continuar com tentativa de salvar para não bloquear por erro transitório
      }
    }

    setIsSaving(true);
    const toastId = showLoading("Salvando perfil...");

    const updatePayload: any = {
      ...data,
      email: user.email,
      phone: data.phone.replace(/\D/g, ''),
      cpf_cnpj: data.cpf_cnpj.replace(/\D/g, ''),
      date_of_birth: format(data.date_of_birth, 'yyyy-MM-dd'),
    };

    const { error } = await supabase.from('profiles').update(updatePayload).eq('id', user.id);
    dismissToast(toastId);
    if (error) {
      showError("Erro ao salvar o perfil. Tente novamente.");
    } else {
      showSuccess("Perfil salvo com sucesso!");
      window.dispatchEvent(new CustomEvent('profileUpdated'));

      // Recalcula a exceção de cadastro incompleto e a permissão real de edição de
      // endereço com os dados recém-salvos, para que a trava volte a valer normalmente
      // assim que o cadastro estiver completo, sem precisar recarregar a página.
      const nowComplete = isProfileComplete(updatePayload);
      setProfileIncomplete(!nowComplete);
      if (!isAdmin) {
        await checkAddressEditPermission(user.id);
      }
    }
    setIsSaving(false);
  };

  if (loading) {
    return <div className="flex justify-center items-center h-[60vh]"><Loader2 className="h-8 w-8 animate-spin text-sky-400" /></div>;
  }

  return (
    <div className="container mx-auto px-4 md:px-6 py-4 md:py-10 text-charcoal-gray">
      <Tabs defaultValue={defaultTab} className="max-w-4xl mx-auto">
        <TabsList className="grid w-full grid-cols-2 bg-stone-100 border border-stone-200 h-14 rounded-2xl p-1">
          <TabsTrigger value="profile" className="data-[state=active]:bg-sky-500 data-[state=active]:text-white text-stone-500 rounded-xl font-bold uppercase text-xs tracking-widest">Meus Dados</TabsTrigger>
          <TabsTrigger value="reviews" className="data-[state=active]:bg-sky-500 data-[state=active]:text-white text-stone-500 rounded-xl font-bold uppercase text-xs tracking-widest">Minhas Avaliações</TabsTrigger>
        </TabsList>
        
        <TabsContent value="profile" className="mt-8">
          <Card className="bg-white border border-stone-200 shadow-xl rounded-[2.5rem] overflow-hidden">
            <CardHeader className="p-8 md:p-10 border-b border-stone-100 bg-stone-50">
              <div className="flex items-center space-x-4 mb-2">
                <div className="p-3 bg-sky-100 rounded-2xl">
                  <User className="h-6 w-6 text-sky-600" />
                </div>
                <div>
                  <CardTitle className="font-black text-3xl tracking-tighter italic uppercase text-charcoal-gray">Meu Perfil.</CardTitle>
                  <CardDescription className="text-stone-500 font-medium">Mantenha seus dados de entrega atualizados.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-8 md:p-10">
              <form onSubmit={handleSubmit(onAttemptSubmit)} className="space-y-10">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-3">
                    <Label htmlFor="first_name" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Nome</Label>
                    <Input id="first_name" {...register('first_name')} className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" />
                    {errors.first_name && <p className="text-xs font-bold text-red-400">{errors.first_name.message}</p>}
                  </div>
                  <div className="space-y-3">
                    <Label htmlFor="last_name" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Sobrenome</Label>
                    <Input id="last_name" {...register('last_name')} className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" />
                    {errors.last_name && <p className="text-xs font-bold text-red-400">{errors.last_name.message}</p>}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="space-y-3">
                      <Label htmlFor="cpf_cnpj" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">CPF / CNPJ</Label>
                      <Input 
                        id="cpf_cnpj" 
                        {...register('cpf_cnpj')} 
                        onChange={(e) => e.target.value = maskCpfCnpj(e.target.value)} 
                        className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" 
                      />
                      {errors.cpf_cnpj && <p className="text-xs font-bold text-red-400">{errors.cpf_cnpj.message}</p>}
                    </div>
                    <div className="space-y-3">
                      <Label htmlFor="gender" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Gênero</Label>
                      <Controller
                        name="gender"
                        control={control}
                        render={({ field }) => (
                          <Select onValueChange={field.onChange} value={field.value}>
                            <SelectTrigger className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors">
                              <SelectValue placeholder="Selecione" />
                            </SelectTrigger>
                            <SelectContent className="bg-white border-stone-200 text-charcoal-gray">
                              <SelectItem value="male">Masculino</SelectItem>
                              <SelectItem value="female">Feminino</SelectItem>
                              <SelectItem value="other">Outro</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                      {errors.gender && <p className="text-xs font-bold text-red-400">{errors.gender.message}</p>}
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  <div className="space-y-3">
                    <Label htmlFor="date_of_birth" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Data de Nascimento</Label>
                    <fieldset disabled={birthDateLocked && !isAdmin && !isGerenteGeral} className="disabled:opacity-60">
                      <Controller name="date_of_birth" control={control} render={({ field }) => <DatePicker value={field.value} onChange={field.onChange} />} />
                    </fieldset>
                    {birthDateLocked && !isAdmin && !isGerenteGeral && <p className="text-xs text-stone-500">Data confirmada no clube. Para corrigir, entre em contato com o suporte.</p>}
                    {errors.date_of_birth && <p className="text-xs font-bold text-red-400">{errors.date_of_birth.message}</p>}
                  </div>
                  <div className="space-y-3">
                    <Label htmlFor="phone" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Telefone</Label>
                    <Input id="phone" placeholder="(48) 99999-9999" {...register('phone')} onChange={(e) => e.target.value = maskPhone(e.target.value)} className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" />
                    {errors.phone && <p className="text-xs font-bold text-red-400">{errors.phone.message}</p>}
                  </div>
                </div>

                <div className="pt-6">
                  <div className="flex items-center space-x-3 mb-8">
                    <div className="p-2 bg-sky-50 rounded-lg">
                      <MapPin className="h-5 w-5 text-sky-600" />
                    </div>
                    <h3 className="font-black text-xl tracking-tighter italic uppercase text-charcoal-gray">Endereço de Entrega.</h3>
                  </div>

                  {/* Show block alert if user cannot edit address and is not admin */}
                  {!addressEditAllowed && (
                    <Alert className="mb-6 bg-rose-50 border-rose-200 text-rose-800">
                      <AlertCircle className="h-4 w-4" />
                      <AlertTitle className="font-bold uppercase text-xs tracking-wider">Endereço bloqueado para edição</AlertTitle>
                      <AlertDescription className="text-xs">
                        A edição do endereço só é liberada após você completar 3 pedidos pagos e entregues. Entre em contato com o suporte para alterar o endereço enquanto isso.
                      </AlertDescription>
                    </Alert>
                  )}

                  {profileIncomplete && (
                    <Alert className="mb-6 bg-sky-50 border-sky-200 text-sky-800">
                      <AlertCircle className="h-4 w-4" />
                      <AlertTitle className="font-bold uppercase text-xs tracking-wider">Complete seu cadastro</AlertTitle>
                      <AlertDescription className="text-xs">
                        Preencha e salve seu telefone e endereço para continuar comprando na loja.
                      </AlertDescription>
                    </Alert>
                  )}

                  {deliveryType === 'correios' && (
                    <Alert className="mb-6 bg-yellow-50 border-yellow-200 text-yellow-800">
                      <Truck className="h-4 w-4" />
                      <AlertTitle className="font-bold uppercase text-xs tracking-wider">Entrega via Correios</AlertTitle>
                      <AlertDescription className="text-xs">
                        Para a região selecionada, os pedidos são enviados via Correios.
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-8">
                    <div className="space-y-3">
                      <Label htmlFor="cep" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">CEP</Label>
                      <div className="flex items-center space-x-3">
                        <Input
                          id="cep"
                          {...register('cep')}
                          onChange={(e) => {
                            const masked = maskCep(e.target.value);
                            e.target.value = masked;
                            if (masked.replace(/\D/g, '').length === 8) {
                              setTimeout(() => handleCepLookup(), 100);
                            }
                          }}
                          className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors"
                          disabled={!addressEditAllowed}
                        />
                        <Button type="button" size="icon" onClick={handleCepLookup} disabled={isFetchingCep || !addressEditAllowed} className="bg-sky-500 hover:bg-sky-400 text-white h-12 w-12 rounded-xl shrink-0">
                          {isFetchingCep ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
                        </Button>
                      </div>
                      {errors.cep && <p className="text-xs font-bold text-red-400">{errors.cep.message}</p>}
                    </div>

                    <div className="space-y-3">
                      <Label htmlFor="street" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Rua</Label>
                      <Input id="street" {...register('street')} readOnly className="bg-stone-100 border-stone-200 h-12 rounded-xl text-stone-500 cursor-not-allowed" />
                      {errors.street && <p className="text-xs font-bold text-red-400">{errors.street.message}</p>}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                      <div className="space-y-3">
                        <Label htmlFor="number" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Número</Label>
                        <Input id="number" {...register('number')} className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" disabled={!addressEditAllowed} />
                        {errors.number && <p className="text-xs font-bold text-red-400">{errors.number.message}</p>}
                      </div>
                      <div className="md:col-span-2 space-y-3">
                        <Label htmlFor="complement" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Complemento *</Label>
                        <Input id="complement" {...register('complement')} className="bg-white border-stone-200 h-12 rounded-xl focus:border-sky-500 transition-colors" disabled={!addressEditAllowed} />
                        {errors.complement && <p className="text-xs font-bold text-red-400">{errors.complement.message}</p>}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <Label htmlFor="neighborhood" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Bairro</Label>
                      <Input id="neighborhood" {...register('neighborhood')} readOnly className="bg-stone-100 border-stone-200 h-12 rounded-xl text-stone-500 cursor-not-allowed" />
                      {errors.neighborhood && <p className="text-xs font-bold text-red-400">{errors.neighborhood.message}</p>}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                      <div className="space-y-3">
                        <Label htmlFor="city" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Cidade</Label>
                        <Input id="city" {...register('city')} readOnly className="bg-stone-100 border-stone-200 h-12 rounded-xl text-stone-500 cursor-not-allowed" />
                        {errors.city && <p className="text-xs font-bold text-red-400">{errors.city.message}</p>}
                      </div>
                      <div className="space-y-3">
                        <Label htmlFor="state" className="text-xs font-black uppercase tracking-[0.2em] text-stone-500">Estado</Label>
                        <Input id="state" {...register('state')} readOnly className="bg-stone-100 border-stone-200 h-12 rounded-xl text-stone-500 cursor-not-allowed" />
                        {errors.state && <p className="text-xs font-bold text-red-400">{errors.state.message}</p>}
                      </div>
                    </div>
                  </div>
                </div>

                <Button type="submit" size="lg" className="w-full bg-sky-500 hover:bg-sky-400 text-white font-black uppercase tracking-[0.2em] h-16 rounded-2xl shadow-[0_15px_30px_-10px_rgba(14,165,233,0.5)] transition-all active:scale-95" disabled={isSaving}>
                  {isSaving ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : 'Salvar Alterações'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="reviews" className="mt-8">
          <Card className="bg-white border border-stone-200 shadow-xl rounded-[2.5rem] overflow-hidden">
            <CardHeader className="p-8 md:p-10 border-b border-stone-100 bg-stone-50">
              <div className="flex items-center space-x-4">
                <div className="p-3 bg-yellow-100 rounded-2xl">
                  <Star className="h-6 w-6 text-yellow-500" />
                </div>
                <div>
                  <CardTitle className="font-black text-3xl tracking-tighter italic uppercase text-charcoal-gray">Minhas Avaliações.</CardTitle>
                  <CardDescription className="text-stone-500 font-medium">Histórico de produtos que você avaliou.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-8 md:p-10">
              <UserReviewsTab />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default ProfilePage;