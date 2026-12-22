import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Save, Upload } from 'lucide-react';
import { IMAGE_PRESET_OPTIONS } from '../../data/seedData';
import type { StoreSettings } from '../../types';
import { formatFriendlyError } from '../../utils/format';
import { ProductImage } from '../ProductImage';

interface AdminSettingsProps {
  settings: StoreSettings;
  onSaveSettings: (next: StoreSettings) => Promise<void>;
  onUploadFile: (file: File, folder?: string) => Promise<string>;
}

const WEEKDAYS = [
  { id: 0, label: 'Dom' },
  { id: 1, label: 'Seg' },
  { id: 2, label: 'Ter' },
  { id: 3, label: 'Qua' },
  { id: 4, label: 'Qui' },
  { id: 5, label: 'Sex' },
  { id: 6, label: 'Sáb' },
];

export function AdminSettings({
  settings,
  onSaveSettings,
  onUploadFile,
}: AdminSettingsProps) {
  const [form, setForm] = useState<StoreSettings>(settings);
  const [paymentText, setPaymentText] = useState(settings.paymentMethods.join('\n'));
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'logo' | 'banner' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    setForm(settings);
    setPaymentText(settings.paymentMethods.join('\n'));
  }, [settings]);

  const updateForm = (updater: (prev: StoreSettings) => StoreSettings) => {
    dirtyRef.current = true;
    setForm(updater);
  };

  const toggleClosedDay = (dayId: number) => {
    updateForm((prev) => ({
      ...prev,
      closedDays: prev.closedDays.includes(dayId)
        ? prev.closedDays.filter((d) => d !== dayId)
        : [...prev.closedDays, dayId],
    }));
  };

  const handleUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'logo' | 'banner'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingField(field);
    setFeedback(null);
    try {
      const url = await onUploadFile(file, 'branding');
      updateForm((prev) => ({
        ...prev,
        [field === 'logo' ? 'logoUrl' : 'heroBannerUrl']: url,
      }));
      setFeedback({
        type: 'success',
        text: 'Imagem enviada! Clique em "Salvar alterações" para publicar.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível enviar a imagem agora.',
      });
    } finally {
      setUploadingField(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((form.heroBannerUrl || '').length > 180000 || (form.logoUrl || '').length > 180000) {
      setFeedback({
        type: 'error',
        text: 'A imagem selecionada ficou muito grande. Tente enviar outra imagem.',
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const methods = paymentText
        .split('\n')
        .map((m) => m.trim())
        .filter(Boolean);
      const nextSettings: StoreSettings = {
        ...form,
        minOrder: Math.max(0, Number(form.minOrder) || 0),
        heroPrice: Math.max(0, Number(form.heroPrice) || 0),
        paymentMethods: methods.length > 0 ? methods : ['PIX', 'Dinheiro'],
      };
      await onSaveSettings(nextSettings);
      dirtyRef.current = false;
      setForm(nextSettings);
      setPaymentText(nextSettings.paymentMethods.join('\n'));
      setFeedback({
        type: 'success',
        text: 'Configurações da loja salvas com sucesso.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Erro ao salvar configurações.'),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            Configurações da loja
          </h1>
          <p className="text-sm text-[#a6998f]">
            Horários, WhatsApp, formas de pagamento, banners e dados do Robert&apos;s Grill.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Salvar alterações'}
        </button>
      </div>

      {feedback && (
        <p
          className={`flex items-center gap-2 text-xs font-medium rounded-xl px-4 py-3 border ${
            feedback.type === 'error'
              ? 'text-red-300 bg-red-500/10 border-red-500/30'
              : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          {feedback.text}
        </p>
      )}

      {/* Store Identity */}
      <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-4">
        <h2 className="font-display text-xl font-bold text-[#faf7f2]">Dados principais</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Nome da loja</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => updateForm((prev) => ({ ...prev, name: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Telefone exibido</label>
            <input
              type="text"
              value={form.phoneDisplay}
              onChange={(e) => updateForm((prev) => ({ ...prev, phoneDisplay: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Endereço completo</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => updateForm((prev) => ({ ...prev, address: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              WhatsApp (somente números com DDI 55)
            </label>
            <input
              type="text"
              value={form.whatsappNumber}
              onChange={(e) => updateForm((prev) => ({ ...prev, whatsappNumber: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm font-mono text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              Pedido mínimo (R$)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={form.minOrder}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, minOrder: Number(e.target.value) || 0 }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm font-mono text-[#faf7f2]"
            />
            {form.minOrder === 0 && (
              <p className="mt-1 text-[11px] text-emerald-400">Sem pedido mínimo</p>
            )}
          </div>
        </div>
      </div>

      {/* Hours & Delivery */}
      <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-4">
        <h2 className="font-display text-xl font-bold text-[#faf7f2]">Horário e entrega</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Abertura</label>
            <input
              type="time"
              value={form.openTime}
              onChange={(e) => updateForm((prev) => ({ ...prev, openTime: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Fechamento</label>
            <input
              type="time"
              value={form.closeTime}
              onChange={(e) => updateForm((prev) => ({ ...prev, closeTime: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Entrega mín. (min)</label>
            <input
              type="number"
              min="1"
              value={form.deliveryTimeMin}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, deliveryTimeMin: Number(e.target.value) || 1 }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm font-mono text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Entrega máx. (min)</label>
            <input
              type="number"
              min="1"
              value={form.deliveryTimeMax}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, deliveryTimeMax: Number(e.target.value) || 30 }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm font-mono text-[#faf7f2]"
            />
          </div>
        </div>

        <div>
          <p className="text-xs font-medium text-[#d6ccc2] mb-2">
            Dias fechados (clique para alternar)
          </p>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => {
              const closed = form.closedDays.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleClosedDay(d.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    closed
                      ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                      : 'bg-[#1d1512] text-[#a6998f] border border-[#312520]'
                  }`}
                >
                  {d.label} {closed ? '(Fechado)' : ''}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Payment methods & Social */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-xl font-bold text-[#faf7f2]">
            Formas de pagamento aceitas
          </h2>
          <p className="text-xs text-[#9c8f85]">Uma opção por linha.</p>
          <textarea
            rows={5}
            value={paymentText}
            onChange={(e) => {
              dirtyRef.current = true;
              setPaymentText(e.target.value);
            }}
            className="w-full rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 py-2.5 text-sm text-[#faf7f2]"
          />
        </div>

        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-xl font-bold text-[#faf7f2]">Redes sociais</h2>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Instagram URL</label>
            <input
              type="url"
              value={form.instagramUrl || ''}
              onChange={(e) => updateForm((prev) => ({ ...prev, instagramUrl: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Facebook URL</label>
            <input
              type="url"
              value={form.facebookUrl || ''}
              onChange={(e) => updateForm((prev) => ({ ...prev, facebookUrl: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
        </div>
      </div>

      {/* Hero Banner & WhatsApp Messages */}
      <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-4">
        <h2 className="font-display text-xl font-bold text-[#faf7f2]">
          Banner promocional, logo e WhatsApp
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Título do destaque</label>
            <input
              type="text"
              value={form.heroTitle || ''}
              onChange={(e) => updateForm((prev) => ({ ...prev, heroTitle: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Preço destaque (R$)</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={form.heroPrice ?? 30}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, heroPrice: Number(e.target.value) || 0 }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm font-mono text-[#faf7f2]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">Subtítulo do destaque</label>
            <input
              type="text"
              value={form.heroSubtitle || ''}
              onChange={(e) => updateForm((prev) => ({ ...prev, heroSubtitle: e.target.value }))}
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>

          <div className="sm:col-span-3 space-y-2">
            <label className="block text-xs font-medium text-[#d6ccc2]">Imagem do banner</label>
            <div className="flex items-start gap-3">
              <div className="w-24 h-16 rounded-xl overflow-hidden bg-[#120c0a] border border-[#312520] shrink-0">
                <ProductImage
                  src={form.heroBannerUrl}
                  alt="Prévia do banner"
                  categoryId="espetinhos"
                  className="w-full h-full"
                />
              </div>
              <div className="flex-1 space-y-2 min-w-0">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.heroBannerUrl || ''}
                    onChange={(e) =>
                      updateForm((prev) => ({ ...prev, heroBannerUrl: e.target.value }))
                    }
                    className="flex-1 min-w-0 h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2]"
                  />
                  <label
                    className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-[#211815] hover:bg-[#2c211d] border border-[#3a2c26] text-xs font-semibold text-[#eab308] whitespace-nowrap ${
                      uploadingField !== null ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingField === 'banner' ? 'Enviando...' : 'Upload'}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingField !== null}
                      onChange={(e) => handleUpload(e, 'banner')}
                      className="hidden"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {IMAGE_PRESET_OPTIONS.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => updateForm((prev) => ({ ...prev, heroBannerUrl: p.url }))}
                      className="px-2.5 py-1 rounded-md border border-[#312520] text-[11px] text-[#a6998f] hover:text-white cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="sm:col-span-3 space-y-2">
            <label className="block text-xs font-medium text-[#d6ccc2]">Logo da loja</label>
            <div className="flex items-start gap-3">
              <div className="w-16 h-16 rounded-xl overflow-hidden bg-[#120c0a] border border-[#312520] shrink-0">
                <ProductImage
                  src={form.logoUrl}
                  alt="Prévia da logo"
                  categoryId="espetinhos"
                  className="w-full h-full"
                />
              </div>
              <div className="flex-1 flex gap-2 min-w-0">
                <input
                  type="text"
                  value={form.logoUrl || ''}
                  onChange={(e) => updateForm((prev) => ({ ...prev, logoUrl: e.target.value }))}
                  className="flex-1 min-w-0 h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2]"
                />
                <label
                  className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-[#211815] hover:bg-[#2c211d] border border-[#3a2c26] text-xs font-semibold text-[#eab308] whitespace-nowrap ${
                    uploadingField !== null ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingField === 'logo' ? 'Enviando...' : 'Upload'}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingField !== null}
                    onChange={(e) => handleUpload(e, 'logo')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              Saudação inicial do WhatsApp
            </label>
            <input
              type="text"
              value={form.whatsappHeaderMessage || ''}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, whatsappHeaderMessage: e.target.value }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
              Mensagem final do WhatsApp
            </label>
            <input
              type="text"
              value={form.whatsappFooterMessage || ''}
              onChange={(e) =>
                updateForm((prev) => ({ ...prev, whatsappFooterMessage: e.target.value }))
              }
              className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2]"
            />
          </div>
        </div>
      </div>
    </form>
  );
}
