import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import type { CartItem, MenuItem, SelectedOption } from '../types';
import { formatBRL } from '../utils/format';
import { ProductImage } from './ProductImage';

interface ProductModalProps {
  item: MenuItem | null;
  onClose: () => void;
  onAddToCart: (cartItem: CartItem) => void;
}

export function ProductModal({ item, onClose, onAddToCart }: ProductModalProps) {
  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);

  useEffect(() => {
    if (!item) return;
    const defaults: Record<string, string[]> = {};
    for (const group of item.optionGroups || []) {
      if (group.required && !group.multiSelect && group.choices.length > 0) {
        defaults[group.id] = [group.choices[0].id];
      } else {
        defaults[group.id] = [];
      }
    }
    setSelectedByGroup(defaults);
    setQuantity(1);
    setNotes('');
    setErrorMsg('');
    setActivePhotoIndex(0);
  }, [item]);

  const selectedOptions = useMemo<SelectedOption[]>(() => {
    if (!item) return [];
    const list: SelectedOption[] = [];
    for (const group of item.optionGroups || []) {
      const pickedIds = selectedByGroup[group.id] || [];
      for (const cid of pickedIds) {
        const choice = group.choices.find((c) => c.id === cid);
        if (choice) {
          list.push({
            groupId: group.id,
            groupTitle: group.title,
            choiceId: choice.id,
            label: choice.label,
            priceDelta: choice.priceDelta,
          });
        }
      }
    }
    return list;
  }, [item, selectedByGroup]);

  if (!item) return null;

  const allPhotos = Array.from(
    new Set(
      [item.imageUrl, ...(item.galleryUrls || [])]
        .map((u) => (u || '').trim())
        .filter(Boolean)
    )
  );
  const activePhoto =
    allPhotos.length > 0
      ? allPhotos[Math.min(activePhotoIndex, allPhotos.length - 1)]
      : item.imageUrl;

  const extrasTotal = selectedOptions.reduce((sum, opt) => sum + opt.priceDelta, 0);
  const unitPrice = item.price + extrasTotal;
  const lineTotal = unitPrice * quantity;

  const toggleChoice = (groupId: string, choiceId: string, multiSelect: boolean, maxSelect: number) => {
    setErrorMsg('');
    setSelectedByGroup((prev) => {
      const current = prev[groupId] || [];
      if (!multiSelect) {
        return { ...prev, [groupId]: [choiceId] };
      }
      if (current.includes(choiceId)) {
        return { ...prev, [groupId]: current.filter((id) => id !== choiceId) };
      }
      if (current.length >= maxSelect) {
        return prev;
      }
      return { ...prev, [groupId]: [...current, choiceId] };
    });
  };

  const handleConfirm = () => {
    for (const group of item.optionGroups || []) {
      if (group.required && (selectedByGroup[group.id] || []).length === 0) {
        setErrorMsg(`Selecione uma opção em "${group.title}".`);
        return;
      }
    }

    const optKey = selectedOptions
      .map((o) => `${o.groupId}:${o.choiceId}`)
      .sort()
      .join('|');
    const cleanNotes = notes.trim().slice(0, 180);
    const cartKey = `${item.id}__${optKey}__${cleanNotes}`;

    onAddToCart({
      cartKey,
      itemId: item.id,
      name: item.name,
      imageUrl: item.imageUrl,
      basePrice: item.price,
      unitPrice,
      quantity,
      selectedOptions,
      notes: cleanNotes || undefined,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] flex flex-col bg-[#16100e] border border-[#312520] rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header image */}
        <div className="relative aspect-[16/9] w-full shrink-0 bg-[#120c0a]">
          <ProductImage
            src={activePhoto}
            alt={item.name}
            categoryId={item.categoryId}
            className="w-full h-full"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#16100e] via-transparent to-black/30 pointer-events-none" />
          <button
            onClick={onClose}
            aria-label="Fechar detalhes do item"
            className="absolute top-3 right-3 h-10 w-10 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          {allPhotos.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Foto anterior"
                onClick={() =>
                  setActivePhotoIndex((idx) => (idx - 1 + allPhotos.length) % allPhotos.length)
                }
                className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-sm cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                aria-label="Próxima foto"
                onClick={() =>
                  setActivePhotoIndex((idx) => (idx + 1) % allPhotos.length)
                }
                className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-full bg-black/60 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-sm cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
              <div className="absolute bottom-2.5 right-3 px-2.5 py-1 rounded-full bg-black/70 text-[11px] font-mono text-[#faf7f2]">
                {Math.min(activePhotoIndex, allPhotos.length - 1) + 1}/{allPhotos.length}
              </div>
            </>
          )}
        </div>

        {allPhotos.length > 1 && (
          <div className="flex items-center gap-2 px-5 pt-2.5 pb-1 overflow-x-auto no-scrollbar shrink-0">
            {allPhotos.map((photoUrl, idx) => (
              <button
                key={`${photoUrl}-${idx}`}
                type="button"
                onClick={() => setActivePhotoIndex(idx)}
                className={`w-14 h-10 rounded-lg overflow-hidden border shrink-0 cursor-pointer transition-all ${
                  idx === Math.min(activePhotoIndex, allPhotos.length - 1)
                    ? 'border-[#eab308] ring-1 ring-[#eab308]'
                    : 'border-[#312520] opacity-70 hover:opacity-100'
                }`}
              >
                <ProductImage
                  src={photoUrl}
                  alt={`${item.name} ${idx + 1}`}
                  categoryId={item.categoryId}
                  className="w-full h-full"
                />
              </button>
            ))}
          </div>
        )}

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 pb-6 pt-2 space-y-6">
          <div>
            {item.popularLabel && (
              <p className="text-xs font-medium text-[#eab308] mb-1">
                {item.popularLabel}
              </p>
            )}
            <h2 className="font-display text-3xl font-bold text-[#faf7f2] tracking-tight leading-tight">
              {item.name}
            </h2>
            <p className="mt-2 text-sm text-[#c7bbb1] leading-relaxed">
              {item.description}
            </p>
            <div className="mt-3 flex items-baseline gap-2.5 font-mono tabular-nums">
              <span className="text-xl font-semibold text-[#eab308]">
                {formatBRL(item.price)}
              </span>
              {item.originalPrice && item.originalPrice > item.price && (
                <span className="text-sm text-[#8d7f74] line-through">
                  {formatBRL(item.originalPrice)}
                </span>
              )}
            </div>
          </div>

          {/* Option Groups */}
          {(item.optionGroups || []).map((group) => {
            const picked = selectedByGroup[group.id] || [];
            return (
              <div key={group.id} className="pt-4 border-t border-[#2a201b]">
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-semibold text-[#faf7f2]">
                    {group.title}
                  </h3>
                  <span className="text-xs text-[#a6998f]">
                    {group.required
                      ? 'Obrigatório'
                      : group.multiSelect
                      ? `Opcional · até ${group.maxSelect}`
                      : 'Opcional'}
                  </span>
                </div>

                <div className="space-y-1.5">
                  {group.choices.map((choice) => {
                    const active = picked.includes(choice.id);
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() =>
                          toggleChoice(
                            group.id,
                            choice.id,
                            group.multiSelect,
                            group.maxSelect
                          )
                        }
                        className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border text-left transition-colors min-h-[46px] cursor-pointer ${
                          active
                            ? 'bg-[#2a1714] border-[#b91c1c] text-[#faf7f2]'
                            : 'bg-[#1d1512] border-[#2e231e] text-[#d6ccc2] hover:border-[#4c3b32]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-sm font-medium">
                          <span
                            className={`w-5 h-5 rounded-${
                              group.multiSelect ? 'md' : 'full'
                            } border flex items-center justify-center shrink-0 transition-colors ${
                              active
                                ? 'bg-[#b91c1c] border-[#b91c1c] text-white'
                                : 'border-[#63534b]'
                            }`}
                          >
                            {active && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                          </span>
                          {choice.label}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-[#eab308] shrink-0">
                          {choice.priceDelta > 0 ? `+ ${formatBRL(choice.priceDelta)}` : 'Incluso'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Notes */}
          <div className="pt-4 border-t border-[#2a201b]">
            <label htmlFor="item-notes" className="block text-sm font-semibold text-[#faf7f2] mb-2">
              Alguma observação?
            </label>
            <textarea
              id="item-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={180}
              rows={2}
              placeholder="Ex: sem cebola, molho à parte, bem passado..."
              className="w-full rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 py-2.5 text-sm text-[#faf7f2] placeholder:text-[#7c6f65] focus:outline-none focus:border-[#eab308]"
            />
          </div>

          {errorMsg && (
            <p className="text-sm font-medium text-red-400">{errorMsg}</p>
          )}
        </div>

        {/* Sticky footer CTA */}
        <div className="shrink-0 p-4 border-t border-[#2a201b] bg-[#16100e] flex items-center gap-3">
          <div className="flex items-center bg-[#211815] border border-[#312520] rounded-xl h-12 shrink-0">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Diminuir quantidade"
              className="w-11 h-12 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] transition-colors cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="w-8 text-center font-mono text-sm font-semibold tabular-nums">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(25, q + 1))}
              aria-label="Aumentar quantidade"
              className="w-11 h-12 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleConfirm}
            className="flex-1 h-12 px-5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span>Adicionar</span>
            <span className="font-mono tabular-nums">{formatBRL(lineTotal)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
