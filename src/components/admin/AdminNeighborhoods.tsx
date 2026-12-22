import { useMemo, useState } from 'react';
import { Check, Plus, Search, Trash2 } from 'lucide-react';
import type { Neighborhood } from '../../types';
import { formatBRL, formatFriendlyError, makeSafeId } from '../../utils/format';

interface AdminNeighborhoodsProps {
  neighborhoods: Neighborhood[];
  onSaveNeighborhood: (hood: Neighborhood) => Promise<void>;
  onRemoveNeighborhood: (id: string) => Promise<void>;
  onBatchUpdateFees: (fee: number) => Promise<void>;
}

function parseFeeInput(raw: string): number {
  const cleaned = raw
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(500, Math.round(num * 100) / 100);
}

export function AdminNeighborhoods({
  neighborhoods,
  onSaveNeighborhood,
  onRemoveNeighborhood,
  onBatchUpdateFees,
}: AdminNeighborhoodsProps) {
  const [search, setSearch] = useState('');
  const [draftFees, setDraftFees] = useState<Record<string, string>>({});
  const [batchFee, setBatchFee] = useState('0');
  const [newHoodName, setNewHoodName] = useState('');
  const [newHoodFee, setNewHoodFee] = useState('0');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [addingHood, setAddingHood] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [applyingBatch, setApplyingBatch] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return neighborhoods.filter((h) => !q || h.name.toLowerCase().includes(q));
  }, [neighborhoods, search]);

  const handleSaveFee = async (hood: Neighborhood) => {
    const raw = draftFees[hood.id] ?? String(hood.fee);
    const parsed = parseFeeInput(raw);
    setBusyId(hood.id);
    setFeedback(null);
    try {
      await onSaveNeighborhood({ ...hood, fee: parsed });
      setDraftFees((prev) => {
        const next = { ...prev };
        delete next[hood.id];
        return next;
      });
      setSavedId(hood.id);
      setTimeout(() => setSavedId((cur) => (cur === hood.id ? null : cur)), 1800);
      setFeedback({
        type: 'success',
        text:
          parsed === 0
            ? `Entrega grátis salva para "${hood.name}".`
            : `Taxa de ${formatBRL(parsed)} salva para "${hood.name}".`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, `Não foi possível salvar a taxa de "${hood.name}".`),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (hood: Neighborhood) => {
    setBusyId(hood.id);
    setFeedback(null);
    try {
      await onSaveNeighborhood({ ...hood, active: !hood.active });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, `Não foi possível alterar "${hood.name}".`),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveNeighborhood = async (hood: Neighborhood) => {
    if (confirmDeleteId !== hood.id) {
      setConfirmDeleteId(hood.id);
      window.setTimeout(() => {
        setConfirmDeleteId((cur) => (cur === hood.id ? null : cur));
      }, 4000);
      return;
    }
    setConfirmDeleteId(null);
    setBusyId(hood.id);
    setFeedback(null);
    try {
      await onRemoveNeighborhood(hood.id);
      setDraftFees((prev) => {
        const next = { ...prev };
        delete next[hood.id];
        return next;
      });
      setFeedback({ type: 'success', text: `Bairro "${hood.name}" removido.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, `Não foi possível excluir "${hood.name}".`),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleBatchApply = async () => {
    const parsed = parseFeeInput(batchFee);
    setApplyingBatch(true);
    setFeedback(null);
    try {
      await onBatchUpdateFees(parsed);
      setDraftFees({});
      setFeedback({
        type: 'success',
        text:
          parsed === 0
            ? `Entrega grátis aplicada em todos os ${neighborhoods.length} bairros.`
            : `Taxa de ${formatBRL(parsed)} aplicada em todos os ${neighborhoods.length} bairros.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível atualizar as taxas em lote.'),
      });
    } finally {
      setApplyingBatch(false);
    }
  };

  const handleAddNeighborhood = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newHoodName.trim();
    if (!clean) return;
    const baseId = makeSafeId(clean) || `bairro-${Date.now()}`;
    const id = neighborhoods.some((h) => h.id === baseId)
      ? `${baseId}-${Date.now().toString(36)}`
      : baseId;
    const fee = parseFeeInput(newHoodFee);
    setAddingHood(true);
    setFeedback(null);
    try {
      await onSaveNeighborhood({ id, name: clean, fee, active: true });
      setNewHoodName('');
      setNewHoodFee('0');
      setFeedback({
        type: 'success',
        text:
          fee === 0
            ? `Bairro "${clean}" adicionado com entrega grátis.`
            : `Bairro "${clean}" adicionado (${formatBRL(fee)}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível adicionar o bairro.'),
      });
    } finally {
      setAddingHood(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
          Bairros e taxas de entrega
        </h1>
        <p className="text-sm text-[#a6998f]">
          {neighborhoods.length} {neighborhoods.length === 1 ? 'bairro cadastrado' : 'bairros cadastrados'}. Use valor <strong className="text-[#d6ccc2]">0</strong> para entrega grátis ou informe qualquer taxa com centavos.
        </p>
      </div>

      {feedback && (
        <p
          className={`text-xs font-medium rounded-xl px-4 py-3 border ${
            feedback.type === 'error'
              ? 'text-red-300 bg-red-500/10 border-red-500/30'
              : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* Search + Batch update + Add */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="relative">
          <Search className="w-4 h-4 text-[#8c7e74] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar bairro..."
            className="w-full h-11 rounded-xl bg-[#16100e] border border-[#312520] pl-10 pr-4 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
          />
        </div>

        <div className="flex items-center gap-2">
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={batchFee}
            onChange={(e) => setBatchFee(e.target.value)}
            placeholder="Taxa padrão R$ (0 = grátis)"
            className="flex-1 h-11 rounded-xl bg-[#16100e] border border-[#312520] px-3 text-sm font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
          />
          <button
            type="button"
            onClick={handleBatchApply}
            disabled={applyingBatch || neighborhoods.length === 0}
            className="px-4 h-11 rounded-xl bg-[#211815] hover:bg-[#2d211d] border border-[#3a2c26] text-xs font-semibold text-[#eab308] whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            {applyingBatch ? 'Aplicando...' : 'Aplicar a todos'}
          </button>
        </div>

        <form onSubmit={handleAddNeighborhood} className="flex items-center gap-2">
          <input
            type="text"
            value={newHoodName}
            onChange={(e) => setNewHoodName(e.target.value)}
            placeholder="Novo bairro..."
            className="flex-1 h-11 rounded-xl bg-[#16100e] border border-[#312520] px-3 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
          />
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={newHoodFee}
            onChange={(e) => setNewHoodFee(e.target.value)}
            title="Taxa (0 = grátis)"
            className="w-20 h-11 rounded-xl bg-[#16100e] border border-[#312520] px-2.5 text-sm font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
          />
          <button
            type="submit"
            disabled={addingHood || !newHoodName.trim()}
            title="Adicionar bairro"
            className="h-11 w-11 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Table */}
      <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#2d221d] text-xs text-[#a6998f]">
              <tr>
                <th className="py-3 px-4 font-medium">Bairro</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium w-48">Taxa de entrega (R$)</th>
                <th className="py-3 px-4 font-medium text-right w-40">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#251c18]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-4 text-center text-xs text-[#9c8f85]">
                    Nenhum bairro encontrado.
                  </td>
                </tr>
              ) : (
                filtered.map((hood) => (
                  <tr key={hood.id} className="hover:bg-[#1c1411] transition-colors">
                    <td className="py-3 px-4 font-medium text-[#faf7f2]">
                      {hood.name}
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={busyId === hood.id}
                        onClick={() => handleToggleActive(hood)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                          hood.active
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-red-500/15 text-red-300'
                        }`}
                      >
                        {hood.active ? 'Atende' : 'Pausado'}
                      </button>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0"
                          value={draftFees[hood.id] ?? String(hood.fee)}
                          onChange={(e) =>
                            setDraftFees((prev) => ({ ...prev, [hood.id]: e.target.value }))
                          }
                          className="w-24 h-9 rounded-lg bg-[#1d1512] border border-[#312520] px-2.5 font-mono text-xs tabular-nums text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                        />
                        {hood.fee === 0 && draftFees[hood.id] === undefined && (
                          <span className="text-[11px] font-medium text-emerald-400">
                            Grátis
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === hood.id}
                          onClick={() => handleSaveFee(hood)}
                          className="inline-flex items-center gap-1 px-3 h-9 rounded-lg bg-[#211815] hover:bg-[#b91c1c] disabled:opacity-50 text-xs font-semibold text-[#faf7f2] transition-colors cursor-pointer"
                        >
                          {busyId === hood.id ? (
                            'Salvando...'
                          ) : savedId === hood.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              Salvo
                            </>
                          ) : (
                            'Salvar'
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === hood.id}
                          onClick={() => handleRemoveNeighborhood(hood)}
                          title={
                            confirmDeleteId === hood.id
                              ? `Clique novamente para confirmar exclusão de ${hood.name}`
                              : `Excluir ${hood.name}`
                          }
                          className={`h-9 rounded-lg cursor-pointer transition-colors disabled:opacity-50 inline-flex items-center justify-center ${
                            confirmDeleteId === hood.id
                              ? 'px-2.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold'
                              : 'w-9 bg-[#211815] hover:bg-red-950/60 text-[#a6998f] hover:text-red-400'
                          }`}
                        >
                          {confirmDeleteId === hood.id ? (
                            'Confirmar'
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
