import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { showError, showSuccess } from '@/utils/toast';

export default function GuestOrderAccessSupport({ orderId }: { orderId: string }) {
  const { user, profile } = useAuth();
  const [reference, setReference] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  if (!user || !['adm', 'gerente_geral', 'gerente'].includes(profile?.role || '')) return null;
  const validReference = /^[A-Za-z0-9_./:-]{3,120}$/.test(reference);

  const issue = async () => {
    if (busy || !verified || !validReference) return;
    setBusy(true);
    setLink('');
    try {
      const { data, error } = await supabase.functions.invoke('issue-order-access', {
        body: { order_id: Number(orderId), verification_reference: reference },
      });
      if (error || !data?.success) {
        showError('Não foi possível gerar o acesso. Confira se é um pedido sem conta e o limite de links ativos.');
        return;
      }
      setLink(new URL(data.confirmation_path, window.location.origin).href);
      setVerified(false);
    } catch {
      showError('Emissão de acesso indisponível. Tente novamente mais tarde.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-auto mt-6 max-w-xl space-y-4 rounded-2xl border border-stone-200 bg-stone-50 p-5 text-left">
      <h3 className="font-bold text-stone-800">Equipe: recuperar acesso de convidado</h3>
      <p className="text-sm text-stone-600">Somente pedidos sem conta. Verifique a identidade pelo canal cadastrado antes de emitir o link. Não use apenas o número do pedido como prova.</p>
      <div className="space-y-2">
        <Label htmlFor="guest-access-reference">Referência do atendimento (sem dados pessoais)</Label>
        <Input id="guest-access-reference" value={reference} maxLength={120} onChange={event => setReference(event.target.value)} placeholder="Atendimento-123" disabled={busy} />
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id="guest-identity-verified" checked={verified} disabled={busy} onCheckedChange={value => setVerified(value === true)} />
        <Label htmlFor="guest-identity-verified" className="text-sm leading-relaxed">Verifiquei a identidade pelo canal cadastrado e registrei o atendimento.</Label>
      </div>
      <Button type="button" onClick={issue} disabled={busy || !verified || !validReference}>{busy ? 'Gerando...' : 'Gerar link seguro por 7 dias'}</Button>
      {link && (
        <div className="space-y-2">
          <Label htmlFor="guest-access-link">Compartilhe somente com o cliente verificado</Label>
          <Input id="guest-access-link" readOnly value={link} onFocus={event => event.target.select()} />
          <Button type="button" variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(link); showSuccess('Link copiado.'); }
            catch { showError('Selecione e copie o link no campo acima.'); }
          }}>Copiar link</Button>
          <p className="text-xs text-stone-500">O link concede acesso ao resumo do pedido. Não o inclua em logs, tickets públicos ou mensagens para outros destinatários.</p>
        </div>
      )}
    </section>
  );
}
