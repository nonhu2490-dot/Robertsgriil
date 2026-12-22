export interface OptionChoice {
  id: string;
  label: string;
  priceDelta: number;
}

export interface OptionGroup {
  id: string;
  title: string;
  required: boolean;
  multiSelect: boolean;
  maxSelect: number;
  choices: OptionChoice[];
}

export interface StoreSettings {
  name: string;
  altName?: string;
  address: string;
  phoneDisplay: string;
  whatsappNumber: string;
  openTime: string;
  closeTime: string;
  closedDays: number[];
  minOrder: number;
  deliveryTimeMin: number;
  deliveryTimeMax: number;
  paymentMethods: string[];
  instagramUrl?: string;
  facebookUrl?: string;
  whatsappHeaderMessage?: string;
  whatsappFooterMessage?: string;
  heroTitle?: string;
  heroSubtitle?: string;
  heroPrice?: number;
  heroBannerUrl?: string;
  logoUrl?: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  order: number;
  active: boolean;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  originalPrice?: number;
  imageUrl?: string;
  galleryUrls?: string[];
  available: boolean;
  featured: boolean;
  popularLabel?: string;
  order: number;
  optionGroups?: OptionGroup[];
}

export interface Neighborhood {
  id: string;
  name: string;
  fee: number;
  active: boolean;
}

export interface SelectedOption {
  groupId: string;
  groupTitle: string;
  choiceId: string;
  label: string;
  priceDelta: number;
}

export interface CartItem {
  cartKey: string;
  itemId: string;
  name: string;
  imageUrl?: string;
  basePrice: number;
  unitPrice: number;
  quantity: number;
  selectedOptions: SelectedOption[];
  notes?: string;
}

export type OrderStatus =
  | 'recebido'
  | 'preparando'
  | 'saiu_entrega'
  | 'entregue'
  | 'cancelado';

export type OrderSource = 'delivery' | 'pdv';

export interface OrderLineItem {
  itemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  optionsSummary?: string;
  notes?: string;
}

export interface Order {
  id: string;
  code: string;
  source: OrderSource;
  status: OrderStatus;
  customerName: string;
  customerPhone?: string;
  address?: string;
  neighborhoodId?: string;
  neighborhoodName: string;
  deliveryFee: number;
  discount: number;
  subtotal: number;
  total: number;
  paymentMethod: string;
  changeFor?: string;
  notes?: string;
  items: OrderLineItem[];
  createdAt?: Date | null;
  updatedAt?: Date | null;
}

export interface CashClosing {
  id: string;
  dateLabel: string;
  openingAmount: number;
  totalSales: number;
  cashTotal: number;
  pixTotal: number;
  cardTotal: number;
  ordersCount: number;
  notes?: string;
  closedByUid: string;
  createdAt?: Date | null;
}

export type AdminTab =
  | 'dashboard'
  | 'pdv'
  | 'orders'
  | 'menu'
  | 'neighborhoods'
  | 'reports'
  | 'settings';

export interface ServerAdminSession {
  email: string;
  token: string;
}

