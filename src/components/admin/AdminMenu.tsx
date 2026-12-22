import { useState } from 'react';
import { Edit2, Plus, Trash2, Upload, X } from 'lucide-react';
import { IMAGE_PRESET_OPTIONS } from '../../data/seedData';
import type { Category, MenuItem } from '../../types';
import { formatBRL, formatFriendlyError, makeSafeId, slugify } from '../../utils/format';
import { ProductImage } from '../ProductImage';

interface AdminMenuProps {
  categories: Category[];
  menuItems: MenuItem[];
  onSaveCategory: (cat: Category) => Promise<void>;
  onRemoveCategory: (id: string) => Promise<void>;
  onSaveMenuItem: (item: MenuItem) => Promise<void>;
  onToggleAvailability: (item: MenuItem) => Promise<void>;
  onRemoveMenuItem: (id: string) => Promise<void>;
  onUploadFile: (file: File, folder?: string) => Promise<string>;
}

export function AdminMenu({
  categories,
  menuItems,
  onSaveCategory,
  onRemoveCategory,
  onSaveMenuItem,
  onToggleAvailability,
  onRemoveMenuItem,
  onUploadFile,
}: AdminMenuProps) {
  const [selectedCat, setSelectedCat] = useState('all');
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [isNewItem, setIsNewItem] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [extraUrlInput, setExtraUrlInput] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const [busyCategoryId, setBusyCategoryId] = useState<string | null>(null);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [modalFeedback, setModalFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const visibleItems =
    selectedCat === 'all'
      ? menuItems
      : menuItems.filter((i) => i.categoryId === selectedCat);

  const openNewItem = () => {
    setIsNewItem(true);
    setModalFeedback(null);
    setExtraUrlInput('');
    setConfirmDeleteItemId(null);
    setEditingItem({
      id: `item-${Date.now()}`,
      categoryId: selectedCat !== 'all' ? selectedCat : categories[0]?.id || 'espetinhos',
      name: '',
      description: '',
      price: 20,
      imageUrl: IMAGE_PRESET_OPTIONS[1].url,
      galleryUrls: [],
      available: true,
      featured: false,
      popularLabel: '',
      order: menuItems.length + 1,
      optionGroups: [],
    });
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCatName.trim();
    if (!clean) return;
    if (categories.some((c) => c.name.trim().toLowerCase() === clean.toLowerCase())) {
      setFeedback({ type: 'error', text: `A categoria "${clean}" já existe.` });
      return;
    }
    const baseId = makeSafeId(clean) || `cat-${Date.now()}`;
    const id = categories.some((c) => c.id === baseId)
      ? `${baseId}-${Date.now().toString(36)}`
      : baseId;

    setAddingCategory(true);
    setFeedback(null);
    try {
      await onSaveCategory({
        id,
        name: clean,
        slug: slugify(clean) || id,
        order: categories.length + 1,
        active: true,
      });
      setNewCatName('');
      setFeedback({ type: 'success', text: `Categoria "${clean}" salva.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível adicionar a categoria.'),
      });
    } finally {
      setAddingCategory(false);
    }
  };

  const handleRemoveCategory = async (cat: Category) => {
    if (confirmDeleteCatId !== cat.id) {
      setConfirmDeleteCatId(cat.id);
      window.setTimeout(() => {
        setConfirmDeleteCatId((cur) => (cur === cat.id ? null : cur));
      }, 4000);
      return;
    }
    setConfirmDeleteCatId(null);
    setBusyCategoryId(cat.id);
    setFeedback(null);
    try {
      await onRemoveCategory(cat.id);
      if (selectedCat === cat.id) {
        setSelectedCat('all');
      }
      setFeedback({ type: 'success', text: `Categoria "${cat.name}" removida.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível excluir a categoria.'),
      });
    } finally {
      setBusyCategoryId(null);
    }
  };

  const handleToggleAvailability = async (item: MenuItem) => {
    setBusyItemId(item.id);
    setFeedback(null);
    try {
      await onToggleAvailability(item);
      setFeedback({
        type: 'success',
        text: `"${item.name}" marcado como ${item.available ? 'pausado' : 'disponível'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível atualizar a disponibilidade do item.'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRemoveItem = async (item: MenuItem) => {
    if (confirmDeleteItemId !== item.id) {
      setConfirmDeleteItemId(item.id);
      window.setTimeout(() => {
        setConfirmDeleteItemId((cur) => (cur === item.id ? null : cur));
      }, 4000);
      return;
    }
    setConfirmDeleteItemId(null);
    setBusyItemId(item.id);
    setFeedback(null);
    try {
      await onRemoveMenuItem(item.id);
      setFeedback({ type: 'success', text: `"${item.name}" excluído do cardápio.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: formatFriendlyError(err, 'Não foi possível excluir o produto.'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingItem) return;
    setUploading(true);
    setModalFeedback(null);
    try {
      const url = await onUploadFile(file, 'products');
      setEditingItem((prev) => (prev ? { ...prev, imageUrl: url } : prev));
      setModalFeedback({
        type: 'success',
        text: 'Foto enviada! Clique em "Salvar produto" para publicar para todos os clientes.',
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar a foto agora. Tente outra imagem ou informe uma URL.';
      setModalFeedback({ type: 'error', text: msg });
    } finally {
      setUploading(false);
    }
  };

  const handleAddExtraUrls = () => {
    if (!editingItem) return;
    const candidates = extraUrlInput
      .split(/[\n,;]+/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (candidates.length === 0) return;

    const invalid = candidates.find(
      (u) =>
        !u.startsWith('https://') &&
        !u.startsWith('http://') &&
        !u.startsWith('/') &&
        !u.startsWith('data:image/')
    );
    if (invalid) {
      setModalFeedback({
        type: 'error',
        text: 'Informe uma URL válida começando com https:// ou http://.',
      });
      return;
    }

    const current = editingItem.galleryUrls || [];
    const merged = Array.from(new Set([...current, ...candidates])).slice(0, 8);
    setEditingItem({ ...editingItem, galleryUrls: merged });
    setExtraUrlInput('');
    setModalFeedback(null);
  };

  const handleRemoveExtraUrl = (targetUrl: string) => {
    if (!editingItem) return;
    setEditingItem({
      ...editingItem,
      galleryUrls: (editingItem.galleryUrls || []).filter((u) => u !== targetUrl),
    });
  };

  const handleMakePrimaryPhoto = (targetUrl: string) => {
    if (!editingItem) return;
    const previousMain = (editingItem.imageUrl || '').trim();
    const rest = (editingItem.galleryUrls || []).filter((u) => u !== targetUrl);
    if (previousMain && previousMain !== targetUrl) {
      rest.unshift(previousMain);
    }
    setEditingItem({
      ...editingItem,
      imageUrl: targetUrl,
      galleryUrls: rest.slice(0, 8),
    });
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.name.trim()) return;
    if ((editingItem.imageUrl || '').length > 180000) {
      setModalFeedback({
        type: 'error',
        text: 'A imagem ficou muito grande. Tente selecionar outra foto.',
      });
      return;
    }
    setSaving(true);
    setModalFeedback(null);
    setFeedback(null);
    try {
      await onSaveMenuItem(editingItem);
      setFeedback({ type: 'success', text: `"${editingItem.name}" salvo com sucesso.` });
      setEditingItem(null);
    } catch (err) {
      setModalFeedback({
        type: 'error',
        text: formatFriendlyError(
          err,
          'Erro ao salvar produto. Verifique sua conexão e tente novamente.'
        ),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            Cardápio &amp; Vitrine
          </h1>
          <p className="text-sm text-[#a6998f]">
            Gerencie categorias, preços, fotos e disponibilidade em tempo real.
          </p>
        </div>

        <button
          onClick={openNewItem}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Novo produto
        </button>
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

      {/* Categories strip + quick add */}
      <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSelectedCat('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              selectedCat === 'all'
                ? 'bg-[#b91c1c] text-white'
                : 'bg-[#211815] text-[#c7bbb1] hover:text-white'
            }`}
          >
            Todas ({menuItems.length})
          </button>
          {categories.map((cat) => (
            <div key={cat.id} className="inline-flex items-center rounded-lg bg-[#211815]">
              <button
                onClick={() => setSelectedCat(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  selectedCat === cat.id
                    ? 'bg-[#b91c1c] text-white'
                    : 'text-[#c7bbb1] hover:text-white'
                }`}
              >
                {cat.name}
              </button>
              <button
                type="button"
                disabled={busyCategoryId === cat.id}
                onClick={() => handleRemoveCategory(cat)}
                title={
                  confirmDeleteCatId === cat.id
                    ? `Clique novamente para confirmar exclusão de ${cat.name}`
                    : `Excluir categoria ${cat.name}`
                }
                className={`pr-2 pl-1 py-1 text-[10px] font-semibold cursor-pointer disabled:opacity-50 ${
                  confirmDeleteCatId === cat.id
                    ? 'text-red-300'
                    : 'text-[#8c7e74] hover:text-red-400'
                }`}
              >
                {confirmDeleteCatId === cat.id ? 'Excluir?' : <X className="w-3 h-3" />}
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddCategory} className="flex gap-2 max-w-sm pt-2 border-t border-[#291f1b]">
          <input
            type="text"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Nova categoria..."
            className="flex-1 h-9 rounded-lg bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
          />
          <button
            type="submit"
            disabled={addingCategory || !newCatName.trim()}
            className="px-3.5 h-9 rounded-lg bg-[#2d221d] hover:bg-[#3a2c26] disabled:opacity-50 text-xs font-semibold text-[#eab308] cursor-pointer"
          >
            {addingCategory ? 'Salvando...' : 'Adicionar'}
          </button>
        </form>
      </div>

      {/* Product cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {visibleItems.map((item) => {
          const catName =
            categories.find((c) => c.id === item.categoryId)?.name || item.categoryId;
          return (
            <div
              key={item.id}
              className="bg-[#16100e] border border-[#2d221d] rounded-2xl overflow-hidden flex flex-col"
            >
              <div className="aspect-[16/9] w-full bg-[#120c0a] relative">
                <ProductImage
                  src={item.imageUrl}
                  alt={item.name}
                  categoryId={item.categoryId}
                  className={`w-full h-full ${item.available ? '' : 'opacity-40 grayscale'}`}
                />
                {!item.available && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-semibold text-red-300">
                    Indisponível
                  </span>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col">
                <p className="text-[11px] text-[#a6998f]">
                  {catName}
                  {item.featured ? ' · Destaque' : ''}
                  {item.popularLabel ? ` · ${item.popularLabel}` : ''}
                </p>
                <h3 className="mt-1 text-base font-semibold text-[#faf7f2] line-clamp-1">
                  {item.name}
                </h3>
                <p className="mt-1 text-xs text-[#a6998f] line-clamp-2 flex-1">
                  {item.description}
                </p>

                <div className="mt-4 pt-3 border-t border-[#291f1b] flex items-center justify-between gap-2">
                  <span className="font-mono text-base font-semibold tabular-nums text-[#eab308]">
                    {formatBRL(item.price)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyItemId === item.id}
                      onClick={() => handleToggleAvailability(item)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                        item.available
                          ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
                      }`}
                    >
                      {busyItemId === item.id
                        ? 'Salvando...'
                        : item.available
                        ? 'Ativo'
                        : 'Pausado'}
                    </button>
                    <button
                      type="button"
                      disabled={busyItemId === item.id}
                      onClick={() => {
                        setIsNewItem(false);
                        setModalFeedback(null);
                        setExtraUrlInput('');
                        setConfirmDeleteItemId(null);
                        setEditingItem({
                          ...item,
                          galleryUrls: item.galleryUrls ? [...item.galleryUrls] : [],
                        });
                      }}
                      title="Editar item"
                      className="p-2 rounded-lg bg-[#211815] hover:bg-[#2d211d] disabled:opacity-50 text-[#faf7f2] cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyItemId === item.id}
                      onClick={() => handleRemoveItem(item)}
                      title={
                        confirmDeleteItemId === item.id
                          ? 'Clique novamente para excluir este produto'
                          : 'Excluir item'
                      }
                      className={`rounded-lg cursor-pointer transition-colors disabled:opacity-50 ${
                        confirmDeleteItemId === item.id
                          ? 'px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold'
                          : 'p-2 bg-[#211815] hover:bg-red-950/60 text-[#a6998f] hover:text-red-400'
                      }`}
                    >
                      {confirmDeleteItemId === item.id ? (
                        'Confirmar'
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Edit / Create Modal */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={() => {
            if (!saving && !uploading) setEditingItem(null);
          }}
        >
          <form
            onSubmit={handleSaveItem}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-[#16100e] border border-[#312520] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-[#faf7f2]">
                {isNewItem ? 'Novo produto' : 'Editar produto'}
              </h2>
              <button
                type="button"
                disabled={saving || uploading}
                onClick={() => setEditingItem(null)}
                className="p-2 text-[#a6998f] hover:text-white cursor-pointer disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                Nome do produto *
              </label>
              <input
                type="text"
                required
                value={editingItem.name}
                onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                  Categoria
                </label>
                <select
                  value={editingItem.categoryId}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, categoryId: e.target.value })
                  }
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                  Preço (R$) *
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  required
                  value={editingItem.price}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, price: Number(e.target.value) || 0 })
                  }
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                  Preço antigo (riscado)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={editingItem.originalPrice || ''}
                  onChange={(e) =>
                    setEditingItem({
                      ...editingItem,
                      originalPrice: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  placeholder="Opcional"
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                  Selo curto (opcional)
                </label>
                <input
                  type="text"
                  maxLength={35}
                  value={editingItem.popularLabel || ''}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, popularLabel: e.target.value })
                  }
                  placeholder="Ex: Mais pedido"
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                Descrição curta
              </label>
              <textarea
                rows={3}
                maxLength={350}
                value={editingItem.description}
                onChange={(e) =>
                  setEditingItem({ ...editingItem, description: e.target.value })
                }
                className="w-full rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 py-2.5 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
              />
            </div>

            <div className="space-y-3">
              <label className="block text-xs font-medium text-[#d6ccc2]">
                Foto principal (dispositivo ou URL externa)
              </label>

              <div className="flex items-start gap-3">
                <div className="w-24 h-[72px] rounded-xl overflow-hidden bg-[#120c0a] border border-[#312520] shrink-0">
                  <ProductImage
                    src={editingItem.imageUrl}
                    alt={editingItem.name || 'Prévia do produto'}
                    categoryId={editingItem.categoryId}
                    className="w-full h-full"
                  />
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editingItem.imageUrl || ''}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, imageUrl: e.target.value })
                      }
                      placeholder="Cole a URL da imagem ou toque em Upload..."
                      className="flex-1 min-w-0 h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                    />
                    <label
                      className={`inline-flex items-center gap-1.5 px-3.5 h-10 rounded-xl bg-[#211815] hover:bg-[#2c211d] border border-[#3a2c26] text-xs font-semibold text-[#eab308] whitespace-nowrap ${
                        uploading ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploading ? 'Enviando...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploading}
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-[#9c8f85]">
                    Fotos do celular são otimizadas automaticamente para abrir rápido para todos os clientes.
                  </p>
                </div>
              </div>

              {modalFeedback && (
                <p
                  className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border leading-relaxed ${
                    modalFeedback.type === 'error'
                      ? 'text-red-300 bg-red-500/10 border-red-500/30'
                      : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
                  }`}
                >
                  {modalFeedback.text}
                </p>
              )}

              <div className="flex flex-wrap gap-1.5">
                {IMAGE_PRESET_OPTIONS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      setModalFeedback(null);
                      setEditingItem({ ...editingItem, imageUrl: preset.url });
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer ${
                      editingItem.imageUrl === preset.url
                        ? 'border-[#eab308] text-[#eab308] bg-[#2a1d14]'
                        : 'border-[#312520] text-[#a6998f] hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* Extra external URLs gallery */}
              <div className="pt-3 border-t border-[#291f1b] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-[#d6ccc2]">
                    Mais fotos via URL externa (opcional)
                  </label>
                  <span className="text-[11px] text-[#9c8f85] tabular-nums">
                    {(editingItem.galleryUrls || []).length}/8 extras
                  </span>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={extraUrlInput}
                    onChange={(e) => setExtraUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddExtraUrls();
                      }
                    }}
                    placeholder="https://site.com/foto-extra.jpg (adicione quantas quiser)"
                    className="flex-1 min-w-0 h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                  />
                  <button
                    type="button"
                    onClick={handleAddExtraUrls}
                    disabled={(editingItem.galleryUrls || []).length >= 8}
                    className="inline-flex items-center gap-1 px-3 h-10 rounded-xl bg-[#211815] hover:bg-[#2c211d] disabled:opacity-50 border border-[#3a2c26] text-xs font-semibold text-[#eab308] whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar URL
                  </button>
                </div>

                {(editingItem.galleryUrls || []).length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
                    {(editingItem.galleryUrls || []).map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="group relative rounded-xl overflow-hidden bg-[#120c0a] border border-[#312520] aspect-[4/3]"
                      >
                        <ProductImage
                          src={url}
                          alt={`Foto extra ${idx + 1}`}
                          categoryId={editingItem.categoryId}
                          className="w-full h-full"
                        />
                        <div className="absolute inset-x-0 bottom-0 p-1 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => handleMakePrimaryPhoto(url)}
                            className="px-1.5 py-0.5 rounded bg-[#211815]/90 hover:bg-[#eab308] text-[10px] font-semibold text-[#faf7f2] hover:text-[#140d0b] cursor-pointer"
                          >
                            Principal
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraUrl(url)}
                            aria-label="Remover foto extra"
                            className="w-5 h-5 rounded bg-black/70 hover:bg-red-600 text-white flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-6 pt-1 text-sm text-[#d6ccc2]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingItem.available}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, available: e.target.checked })
                  }
                  className="accent-[#b91c1c] w-4 h-4"
                />
                Disponível para venda
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingItem.featured}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, featured: e.target.checked })
                  }
                  className="accent-[#eab308] w-4 h-4"
                />
                Destaque / Mais pedido
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#291f1b]">
              <button
                type="button"
                disabled={saving || uploading}
                onClick={() => setEditingItem(null)}
                className="px-4 h-10 rounded-xl border border-[#312520] text-xs font-medium text-[#d6ccc2] hover:bg-[#211815] cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || uploading}
                className="px-5 h-10 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Salvando...' : uploading ? 'Aguarde foto...' : 'Salvar produto'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
