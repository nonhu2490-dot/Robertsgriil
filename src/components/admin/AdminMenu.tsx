import { useState } from 'react';
import { Edit2, Plus, Trash2, Upload, X } from 'lucide-react';
import { IMAGE_PRESET_OPTIONS } from '../../data/seedData';
import type { Category, MenuItem } from '../../types';
import { formatBRL, makeSafeId, slugify } from '../../utils/format';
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
    setEditingItem({
      id: `item-${Date.now()}`,
      categoryId: categories[0]?.id || 'espetinhos',
      name: '',
      description: '',
      price: 20,
      imageUrl: IMAGE_PRESET_OPTIONS[1].url,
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
    const id = makeSafeId(clean) || `cat-${Date.now()}`;
    await onSaveCategory({
      id,
      name: clean,
      slug: slugify(clean) || id,
      order: categories.length + 1,
      active: true,
    });
    setNewCatName('');
    setFeedback({ type: 'success', text: `Categoria "${clean}" salva.` });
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

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editingItem.name.trim()) return;
    if ((editingItem.imageUrl || '').length > 500) {
      setModalFeedback({
        type: 'error',
        text: 'A URL da imagem é muito longa (máximo 500 caracteres). Use o botão Upload.',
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
    } catch {
      setModalFeedback({
        type: 'error',
        text: 'Erro ao salvar produto. Verifique se sua conta de administrador está conectada.',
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
                onClick={() => onRemoveCategory(cat.id)}
                title={`Excluir categoria ${cat.name}`}
                className="pr-2 pl-0.5 text-[#8c7e74] hover:text-red-400 cursor-pointer"
              >
                <X className="w-3 h-3" />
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
            className="px-3.5 h-9 rounded-lg bg-[#2d221d] hover:bg-[#3a2c26] text-xs font-semibold text-[#eab308] cursor-pointer"
          >
            Adicionar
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
                      onClick={() => onToggleAvailability(item)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        item.available
                          ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
                      }`}
                    >
                      {item.available ? 'Ativo' : 'Pausado'}
                    </button>
                    <button
                      onClick={() => {
                        setIsNewItem(false);
                        setModalFeedback(null);
                        setEditingItem({ ...item });
                      }}
                      title="Editar item"
                      className="p-2 rounded-lg bg-[#211815] hover:bg-[#2d211d] text-[#faf7f2] cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onRemoveMenuItem(item.id)}
                      title="Excluir item"
                      className="p-2 rounded-lg bg-[#211815] hover:bg-red-950/60 text-[#a6998f] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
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
          onClick={() => setEditingItem(null)}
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
                onClick={() => setEditingItem(null)}
                className="p-2 text-[#a6998f] hover:text-white cursor-pointer"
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
                  step="0.50"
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
                  step="0.50"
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

            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-[#d6ccc2]">
                Foto do produto (envio automático para Vercel Blob)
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
                      placeholder="URL da imagem ou clique em Upload..."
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
                        accept="image/jpeg,image/png,image/webp,image/gif"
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
                onClick={() => setEditingItem(null)}
                className="px-4 h-10 rounded-xl border border-[#312520] text-xs font-medium text-[#d6ccc2] hover:bg-[#211815] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 h-10 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Salvando...' : 'Salvar produto'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
