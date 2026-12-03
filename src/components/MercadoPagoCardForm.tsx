import { memo, useEffect, useRef, useState } from 'react';
import { initMercadoPago, CardPayment } from '@mercadopago/sdk-react';
import { Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';

interface MercadoPagoCardFormProps {
  amount: number;
  publicKey: string;
  onSubmit: (formData: any) => Promise<void>;
}

const MercadoPagoCardForm = memo(({ amount, publicKey, onSubmit }: MercadoPagoCardFormProps) => {
  const [initialized, setInitialized] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const onSubmitRef = useRef(onSubmit);
  const submittingRef = useRef(false);
  useEffect(() => { onSubmitRef.current = onSubmit; }, [onSubmit]);

  useEffect(() => {
    setInitialized(false);
    setReady(false);
    setLoadError(false);
    try {
      initMercadoPago(publicKey, { locale: 'pt-BR' });
      setInitialized(true);
    } catch {
      setLoadError(true);
    }
  }, [publicKey]);

  const stableOnSubmit = useRef(async (formData: any) => {
    if (submittingRef.current) throw new Error('Já existe um pagamento em processamento.');
    submittingRef.current = true;
    try {
      await onSubmitRef.current(formData);
    } finally {
      submittingRef.current = false;
    }
  }).current;

  if (loadError) return (
    <Alert variant="destructive">
      <AlertDescription>Não foi possível carregar o formulário seguro. Se já enviou os dados, consulte o pedido antes de tentar novamente.</AlertDescription>
    </Alert>
  );

  return (
    <div className="space-y-3">
      {!ready && (
        <div className="flex items-center justify-center py-8 bg-stone-50 rounded-2xl border border-stone-100">
          <Loader2 className="h-6 w-6 animate-spin text-sky-500 mr-3" />
          <span className="text-sm text-slate-700 font-medium">Carregando formulário seguro...</span>
        </div>
      )}
      {initialized && amount > 0 && (
        <CardPayment
          key={`${publicKey}:${amount}`}
          initialization={{ amount }}
          customization={{
            paymentMethods: { minInstallments: 1, maxInstallments: 12 },
            visual: {
              style: {
                theme: 'flat',
                customVariables: {
                  formBackgroundColor: '#ffffff',
                  baseColor: '#0ea5e9',
                  baseColorFirstVariant: '#0284c7',
                  baseColorSecondVariant: '#0369a1',
                  errorColor: '#ef4444',
                  textPrimaryColor: '#0f172a',
                  textSecondaryColor: '#64748b',
                  inputBackgroundColor: '#f8fafc',
                  borderRadiusSmall: '8px',
                  borderRadiusMedium: '12px',
                  borderRadiusLarge: '16px',
                  fontSizeExtraSmall: '11px',
                  fontSizeSmall: '13px',
                  fontSizeMedium: '14px',
                  fontSizeLarge: '16px',
                },
              },
            },
          }}
          onSubmit={stableOnSubmit}
          onReady={() => setReady(true)}
          onError={() => {
            console.warn('[MercadoPagoCardForm] Secure card form unavailable');
            setLoadError(true);
          }}
        />
      )}
    </div>
  );
});

MercadoPagoCardForm.displayName = 'MercadoPagoCardForm';
export default MercadoPagoCardForm;
