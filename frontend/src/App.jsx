import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { LockKeyhole, Mail } from 'lucide-react';
import apiClient from './api/axios.js';
import NotificationChannelStatus from './components/NotificationChannelStatus.jsx';
import {
  fetchNotificationChannelStatuses,
  getEmailDeliveryStatus,
  getNotificationStatusLabel,
} from './notificationChannelStatus.js';
import { Activity, AlertTriangle, ArrowLeft, ArrowRight, BadgeCheck, Banknote, BarChart3, Bell, Bookmark, BookOpen, BriefcaseBusiness, Building2, Cake, Calculator, CalendarCheck, CalendarDays, CalendarRange, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, Church, Circle, CircleCheck, ClipboardCheck, ClipboardList, Clock3, Compass, Copy, CreditCard, Database, Download, ExternalLink, Eye, EyeOff, FileText, GraduationCap, Heart, History, Home, Image, Inbox, Info, Languages, LayoutDashboard, LifeBuoy, LogOut, MapPin, Maximize2, Menu, MessagesSquare, MessageSquareWarning, MonitorSmartphone, Moon, Music2, Package, Palette, PanelLeftClose, PanelLeftOpen, PartyPopper, Phone, Plug, PlusSquare, Printer, Puzzle, RefreshCw, RotateCcw, Search, Send, Server, Settings, Share2, Shield, ShieldCheck, SlidersHorizontal, Sparkles, Star, Store, Sun, Tags, Target, Ticket, TrendingUp, Trophy, Upload, User, UserCircle, UserPlus, UserRound, UserRoundCog, Users, Wallet, WalletCards, Wrench, X } from 'lucide-react';
import {
  GENERAL_SETTINGS_SECTIONS,
  getGeneralSettingsSectionDirty,
  getGeneralSettingsSectionForField,
  getGeneralSettingsStatusLabel,
  resolveGeneralSettingsSection,
} from './generalSettingsSections.js';
import {
  INQUIRY_TYPES,
  buildContactInfo,
  getContactSubmissionFieldErrors,
  getContactSubmissionReference,
  getContactSubmissionEmailStatus,
  validateContactForm,
} from './contactUtils.js';
const GoogleOfficeMap = React.lazy(() => import('./components/GoogleOfficeMap.jsx'));
const AdminOfficeLocationMap = React.lazy(() => import('./components/AdminOfficeLocationMap.jsx'));
const OfficeDirections = React.lazy(() => import('./components/OfficeDirections.jsx'));
import {
  formatOfficeAddress,
  getGoogleMapsLinks,
  isValidOfficeCoordinates,
} from './officeLocationUtils.js';
import { formatEventBudget, formatEventDate, formatEventDateOnly, formatEventTime } from './eventUtils.js';
import { formatNotificationBadgeCount, getLanguage, setLanguage, setPlatformDefaultLanguage, translate, translateText, useLanguage } from './language.js';
import { setTheme, useTheme } from './theme.js';
import { summarizeProviderEventDashboard } from './providerEventDashboardUtils.js';
import {
  clearPlatformSessionHint,
  createAuthSessionLoader,
  getAuthSessionMode,
  hasPlatformSessionHint,
  isSessionRequiredPath,
  shouldProbeAuthSession,
  setPlatformSessionHint,
} from './authSession.js';
import {
  ADMIN_UNAVAILABLE_SLUGS,
  adminPathForSlug,
  adminPermissionForSlug,
  adminSlugFromPath,
  firstAuthorizedAdminSlug,
  filterAdminMenuItems,
  hasAdminPermission,
  legacyRoleManagementTabForPath,
} from './adminNavigation.js';
import {
  getAuthorizedProviderNavigationItems,
  getProviderDashboardSectionId,
  providerNavigationFlat,
  PROVIDER_DASHBOARD_SECTIONS,
} from './providerNavigation.js';
import {
  CUSTOMER_DASHBOARD_NAVIGATION,
  customerDashboardViewPath,
  customerDiscoverSearchPath,
  getCustomerDashboardWorkspaceView,
  getCustomerDashboardView,
  getCustomerDashboardMainMenuItem,
} from './customerNavigation.js';
import {
  authenticateAdministrator,
  authenticatePlatformUser,
  dashboardPathForRole,
  postLoginRedirectForRole,
  mainRoleForRole,
  getAdministratorSessionExpiredRedirect,
} from './adminAuthentication.js';
import { withStableKeys } from './listKeys.js';
import { getHomepageLocationOptions } from './homepageUtils.js';
import HomepageSearch from './HomepageSearch.jsx';
import HomepageImage from './HomepageImage.jsx';
import AuthLayout from './components/AuthLayout.jsx';
import AuthCard from './components/AuthCard.jsx';
import Header from './components/Header/Header.jsx';
import BrandLogo from './components/common/BrandLogo.jsx';
import Logo from './components/Logo.js';
import SplashScreen from './components/SplashScreen.jsx';
import ContactTopBar from './ContactTopBar.js';
import AppFooter from './AppFooter.js';
import GuestRsvpPage from './GuestRsvpPage.jsx';
import PublicNavigation from './PublicNavigation.jsx';
import aboutHeroImage from './assets/auth-bg.jpg';
import { getEventCategoryTranslationKey, getListingFiltersFromPath, validateCategoryName } from './publicNavigationUtils.js';
const PostsFeed = React.lazy(() => import('./PostsFeed.jsx'));
const PostDetailPage = React.lazy(() => import('./PostsFeed.jsx').then(({ PostDetailPage: Component }) => ({ default: Component })));
const MapSection = React.lazy(() => import('./components/MapSection.jsx'));
const CompareProvidersPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ CompareProvidersPage }) => ({ default: CompareProvidersPage })));
const EventCalendarPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ EventCalendarPage }) => ({ default: EventCalendarPage })));
const MyFavoritesPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ MyFavoritesPage }) => ({ default: MyFavoritesPage })));
const PopularVenuesPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ PopularVenuesPage }) => ({ default: PopularVenuesPage })));
const RecentlyViewedPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ RecentlyViewedPage }) => ({ default: RecentlyViewedPage })));
const RecommendationsPage = React.lazy(() => import('./NavigationFeatures.jsx').then(({ RecommendationsPage }) => ({ default: RecommendationsPage })));
import { getComparedServiceIds, getComparedProviderIds, toggleComparedService, toggleComparedProvider } from './navigationFeatureUtils.js';
import { clearDemoSession, isValidDemoPassword, normalizeDemoProfile, readDemoProfile, readDemoSession, saveDemoAccount, saveDemoProfile, saveDemoSession } from './utils/demoAuth.js';
import { readDemoProfilePhoto, removeDemoProfilePhoto, saveDemoProfilePhoto } from './utils/demoProfileStorage.js';
import { buildOAuthStartUrl, getConfiguredOAuthProviders } from './oauthProviders.js';
import { isValidRegistrationPhone, validateRegistrationForm } from './registrationValidation.js';
import { FormField, PasswordInput, RegistrationInput } from './components/RegistrationFormFields.jsx';
import PasswordPolicyChecklist from './components/PasswordPolicyChecklist.jsx';
import { usePasswordPolicy } from './usePasswordPolicy.js';
const pageModules = () => import('./pages/index.jsx');
const EventCountdown = React.lazy(() => pageModules().then(({ EventCountdown }) => ({ default: EventCountdown })));
const EventDetailsPage = React.lazy(() => pageModules().then(({ EventDetailsPage }) => ({ default: EventDetailsPage })));
const MyEventBookingsPage = React.lazy(() => pageModules().then(({ MyEventBookingsPage }) => ({ default: MyEventBookingsPage })));
const ProviderEventWorkspace = React.lazy(() => import('./ProviderEventWorkspace.jsx'));
const ProviderServiceWorkspace = React.lazy(() => import('./ProviderServiceWorkspace.jsx'));
const ProviderProductMarketplace = React.lazy(() => import('./MarketplaceProductWorkspaces.jsx').then(({ ProviderProductMarketplace: Component }) => ({ default: Component })));
const CustomerProductMarketplace = React.lazy(() => import('./MarketplaceProductWorkspaces.jsx').then(({ CustomerProductMarketplace: Component }) => ({ default: Component })));
const CustomerProductsManagement = React.lazy(() => import('./CustomerProductsManagement.jsx'));
const ProviderDashboardOverview = React.lazy(() => import('./components/dashboard/provider/ProviderDashboardOverview.jsx'));
const ProviderReports = React.lazy(() => import('./ProviderReports.jsx'));
const ProviderPostsManagement = React.lazy(() => import('./ProviderPosts.jsx'));
const ProviderBookingManagement = React.lazy(() => import('./components/dashboard/provider/ProviderBookingManagement.jsx'));
const ProviderBusinessManagement = React.lazy(() => import('./components/dashboard/provider/ProviderBusinessManagement.jsx'));
const ProviderCustomerManagement = React.lazy(() => import('./ProviderCustomerManagement.jsx'));
const ProviderSupportWorkspace = React.lazy(() => import('./CustomerSupportWorkspace.jsx'));
const CustomerWorkspace = React.lazy(() => import('./pages/customer/index.jsx').then(({ CustomerWorkspace }) => ({ default: CustomerWorkspace })));
const CustomerBookingDetailsPage = React.lazy(() => import('./pages/customer/index.jsx').then(({ CustomerBookingDetailsPage }) => ({ default: CustomerBookingDetailsPage })));
const ServiceCategoriesPage = React.lazy(() => pageModules().then(({ ServiceCategoriesPage }) => ({ default: ServiceCategoriesPage })));
const AIChat = React.lazy(() => import('./AIChat.jsx'));
import AIChatWidget from './AIChatWidget.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { formatCustomerMoney } from './customerMoney.js';
import {
  createCustomerDashboardOverviewRequests,
  getCustomerDashboardEndpoints,
} from './customerDashboardData.js';
import { createProviderEventDashboardOverviewRequests } from './providerEventDashboardData.js';
import { getProviderServiceDashboardEndpoints } from './providerServiceDashboardData.js';
import { requestDashboardData } from './dashboardRequests.js';
const CustomerDashboardOverview = React.lazy(() => import('./components/dashboard/customer/CustomerDashboardOverview.jsx'));
const CustomerDiscover = React.lazy(() => import('./CustomerDiscover.jsx'));
const CustomerEngagement = React.lazy(() => import('./CustomerEngagement.jsx'));
const AdminUserManagement = React.lazy(() => import('./AdminUserManagement.jsx'));
const AdminRoleManagement = React.lazy(() => import('./AdminRoleManagement.jsx'));
const AdminServiceManagement = React.lazy(() => import('./AdminServiceManagement.jsx'));
const AdminProviderVerification = React.lazy(() => import('./AdminVendorVerification.jsx'));
const AdminProviderManagement = React.lazy(() => import('./AdminVendorManagement.jsx'));
const AdminEventManagement = React.lazy(() => import('./AdminEventManagement.jsx'));
const AdminBookingManagement = React.lazy(() => import('./AdminBookingManagement.jsx'));
const AdminReviewsComplaints = React.lazy(() => import('./AdminReviewsComplaints.jsx'));
const AdminFinancialManagement = React.lazy(() => import('./AdminFinancialManagement.jsx'));
const AdminNotifications = React.lazy(() => import('./AdminNotifications.jsx'));
const AdminCommunication = React.lazy(() => import('./AdminCommunication.jsx'));
const AdminDashboardOverview = React.lazy(() => import('./AdminDashboardOverview.jsx'));
const AdminReportsCharts = React.lazy(() => import('./AdminReportsCharts.jsx'));
const AdminAuditLogs = React.lazy(() => import('./AdminAuditLogs.jsx'));
const AdminProfile = React.lazy(() => import('./AdminProfile.jsx'));
const AdminAccountSettings = React.lazy(() => import('./AdminAccountSettings.jsx'));
const AdminContentManagement = React.lazy(() => import('./AdminContentManagement.jsx'));
const AdminPosts = React.lazy(() => import('./AdminPosts.jsx'));
const AdminLoyaltyManagement = React.lazy(() => import('./AdminLoyaltyManagement.jsx'));
import HomeHeroSlider from './HomeHeroSlider.jsx';
import './vendorDirectory.css';

const DEMO_AUTH_ENABLED = false;
const menuGroups = [
  {
    id: 'admin-main-menu',
    label: '',
    items: [
      ['overview', 'nav.admin.groupDashboard', LayoutDashboard],
      ['users', 'nav.admin.groupUserManagement', Users],
      ['roles', 'nav.admin.groupRoleManagement', ShieldCheck],
      ['all-providers', 'nav.admin.groupProviderManagement', Store],
      ['event-operations', 'nav.admin.eventOperationsManagement', CalendarRange],
      ['payments', 'nav.admin.groupFinancialManagement', WalletCards],
      ['posts', 'nav.admin.groupContentManagement', FileText],
      ['messages', 'nav.admin.groupCommunication', MessagesSquare],
      ['notifications', 'nav.dashboard.notifications', Bell],
      ['reports', 'nav.admin.groupReports', ChartNoAxesCombined],
      ['settings', 'nav.admin.groupSystemManagement', Settings],
      ['account-settings', 'nav.admin.groupAccount', Settings],
      ['logout', 'nav.dashboard.logout', LogOut],
    ],
  },
];
const adminSectionTabs = [
  {
    id: 'dashboard',
    label: 'nav.admin.groupDashboard',
    items: [
      ['overview', 'nav.admin.dashboardOverview'],
    ],
  },
  {
    id: 'users',
    label: 'nav.admin.groupUserManagement',
    items: [
      ['users', 'nav.admin.allUsers'],
      ['customers', 'nav.admin.customers'],
      ['providers', 'nav.admin.providers'],
    ],
  },
  {
    id: 'providers',
    label: 'nav.admin.groupProviderManagement',
    items: [
      ['all-providers', 'nav.admin.allProviders'],
      ['verification-requests', 'nav.admin.verificationRequests'],
      ['approved-providers', 'nav.admin.approvedProviders'],
      ['rejected-providers', 'nav.admin.rejectedProviders'],
    ],
  },
  {
    id: 'events',
    label: 'nav.admin.groupEventManagement',
    items: [['events', 'nav.admin.allEvents']],
  },
  {
    id: 'categories',
    label: 'nav.admin.groupServiceManagement',
    items: [['services', 'nav.admin.allServices']],
  },
  {
    id: 'bookings',
    label: 'nav.admin.groupBookingManagement',
    items: [['bookings', 'nav.admin.allBookings']],
  },
  {
    id: 'posts',
    label: 'nav.admin.groupContentManagement',
    items: [['posts', 'nav.admin.posts']],
  },
  {
    id: 'reports',
    label: 'nav.admin.groupReports',
    items: [['reports', 'nav.admin.reportsAnalytics']],
  },
  {
    id: 'settings',
    label: 'nav.admin.groupSystemManagement',
    items: [
      ['settings', 'nav.admin.systemSettings'],
      ['audit-logs', 'nav.dashboard.auditLogs'],
    ],
  },
  {
    id: 'profile',
    label: 'nav.admin.groupAccount',
    items: [
      ['profile', 'nav.admin.adminProfile'],
      ['account-settings', 'nav.admin.accountSettings'],
    ],
  },
];
const menu = menuGroups.flatMap((group) => group.items);
const staticAdminMenuGroups = menuGroups;
const adminSidebarParentByRoute = {
  customers: 'users',
  providers: 'users',
  'access-control': 'roles',
  vendors: 'all-providers',
  'vendor-verification': 'all-providers',
  'verification-requests': 'all-providers',
  'approved-providers': 'all-providers',
  'rejected-providers': 'all-providers',
  'pending-events': 'events',
  'approved-events': 'events',
  'rejected-events': 'events',
  'booking-status': 'bookings',
  'booking-disputes': 'bookings',
  transactions: 'payments',
  refunds: 'payments',
  'homepage-content': 'posts',
  'hero-images': 'posts',
  messages: 'notifications',
  complaints: 'notifications',
  'user-reports': 'reports',
  'event-reports': 'reports',
  'booking-reports': 'reports',
  'financial-reports': 'payments',
  'provider-performance': 'reports',
  'audit-logs': 'settings',
  profile: 'account-settings',
  'account-settings': 'account-settings',
};
const modules = {
  users:{title:'User Management', endpoint:'users', columns:['id','full_name','email','phone','roles','status','created_at'], fields:[['full_name','Full name','text'],['email','Email','email'],['phone','Phone','text']], create:true, actions:['role','status']},
  roles:{title:'Role and Permission Management', endpoint:'roles', columns:['id','name','description','is_active','created_at'], fields:[['name','Role name','text'],['description','Description','text']], create:true, actions:['permissions']},
  vendors:{title:'Provider Verification', endpoint:'vendors', columns:['id','business_name','user_id','category_id','city','verification_status','verification_reason','verified_at'], actions:['verify','reject']},
  categories:{title:'Categories', endpoint:'categories', columns:['id','name','description','is_active','created_at'], fields:[['name','Category name','text'],['description','Description','text']], create:true, actions:['edit','deactivate']},
  events:{title:'Event Management', endpoint:'events', columns:['id','title','event_type','organizer_id','city','venue','start_date','capacity','status'], fields:[['organizer_id','Provider user ID','number'],['title','Title','text'],['event_type','Event type','text'],['description','Description (optional)','textarea'],['city','City (optional)','text'],['venue','Venue (optional)','text'],['cover_image_url','Cover image URL (optional)','url'],['start_date','Start date','datetime-local'],['end_date','End date (optional)','datetime-local'],['budget','Budget (optional)','number'],['capacity','Capacity (optional)','number'],['status','Status','select','draft,active,booked,in_progress,completed,cancelled'],['notes','Notes (optional)','textarea']], create:true, actions:['edit','deactivate']},
  bookings:{title:'Booking Management', endpoint:'bookings', columns:['id','event_id','vendor_id','service_description','quoted_amount','currency','status','moderation_reason','created_at'], actions:['moderate']},
  'package-requests':{title:'Event Package Requests', endpoint:'event-package-requests', columns:['id','event_id','event_title','event_type','requested_date','requested_location','requester_name','requester_email','service_category','guest_count','budget','notes','status','created_at'], actions:['package-status'], statuses:['new','reviewed','replied','closed']},
  reviews:{title:'Reviews and Complaints', endpoint:'reviews', columns:['id','booking_id','rating','comment','status','created_at'], actions:['review']},
  complaints:{title:'Reviews and Complaints', endpoint:'complaints', columns:['id','user_id','booking_id','subject','details','status','resolution','created_at'], actions:['complaint']},
  messages:{title:'Contact Messages', endpoint:'contact', columns:['reference_id','full_name','email','phone','subject','inquiry_type','message','read_status','status','created_at','archived_at'], actions:['view','read','status','archive','delete'], statuses:['new','reviewed','in_progress','replied','resolved','closed'], inquiryTypes:INQUIRY_TYPES},
  notifications:{title:'Notifications', endpoint:'notifications', columns:['id','user_id','title','message','status','created_at'], readonly:true},
  'audit-logs':{title:'Audit Logs', endpoint:'audit-logs', columns:['id','actor_id','action','entity_type','entity_id','details','ip_address','created_at'], readonly:true},
};
const permissions = ['users:read','users:write','vendors:verify','events:write','bookings:moderate','payments:read','reviews:moderate','categories:write','reports:read','notifications:write'];

function canRoleAccessPath(role, path) {
  const destination = String(path || '');
  if (!destination.startsWith('/') || destination.startsWith('//')) return false;
  const pathname = destination.split('?')[0];
  const mainRole = mainRoleForRole(role);
  if (/^\/admin(?:\/|$)/.test(pathname)) return mainRole === 'admin';
  if (/^\/provider\/dashboard(?:\/|$)/.test(pathname)) return mainRole === 'provider';
  if (/^\/customer\/(?:dashboard|bookings)(?:\/|$)/.test(pathname)
    || pathname === '/my-bookings' || pathname === '/my-favorites') return mainRole === 'customer';
  if (/^\/ai-chat(?:\/|$)/.test(pathname)) return ['customer', 'provider'].includes(mainRole);
  return false;
}

const dashboardMenuIcons = {
  overview: LayoutDashboard,
  vendors: BriefcaseBusiness,
  services: Search,
  categories: Tags,
  bookings: ClipboardList,
  history: History,
  events: CalendarDays,
  calendar: CalendarRange,
  guests: Users,
  favorites: Heart,
  'saved-services': Bookmark,
  quotations: MessageSquareWarning,
  payments: Wallet,
  messages: MessageSquareWarning,
  reviews: Star,
  notifications: Bell,
  profile: UserRound,
  account: UserRound,
  settings: Settings,
  verification: BadgeCheck,
  'add-edit-services': BriefcaseBusiness,
  'manage-quotations': FileText,
  pricing: CreditCard,
  availability: CalendarCheck,
  requests: ClipboardList,
  confirmed: CircleCheck,
  reports: ChartNoAxesCombined,
  budget: Calculator,
  inbox: Inbox,
  messagesSquare: MessagesSquare,
  walletCards: WalletCards,
  userRoundCog: UserRoundCog,
};

const customerSidebarGroupIcons = {
  dashboard: LayoutDashboard,
  discover: Compass,
  'my-events': CalendarDays,
  bookings: ClipboardList,
  payments: Wallet,
  groups: Users,
  products: Package,
  engagement: Heart,
  support: LifeBuoy,
  settings: Settings,
  logout: LogOut,
};

function AuthBrand({ showEventHubLogo = true }) {
  return <div className="auth-brand" aria-label="EventHub">
    {showEventHubLogo && <Logo size="lg" variant="full" />}
  </div>;
}

function Sidebar({ roleTitle, groups, activePage, onNavigate, collapsed, mobileOpen, onCloseMobile, language, className = '', customerUser, adminUser, providerUser, onLogout, flat = false, showAllGroupsWhenCollapsed = false }) {
  const authSessionState = useAuthSessionSnapshot();
  const isFlat = flat || groups.length === 1 && !groups[0].label;
  const activeSidebarPage = adminUser ? adminSidebarParentByRoute[activePage] || activePage : activePage;
  const activeGroupId = groups.find((group) => group.items.some(([itemId]) => itemId === activePage))?.id;
  const hasCustomerLogoutMenuItem = groups.some((group) => group.items.some(([itemId]) => itemId === 'logout'));
  const [expandedGroups, setExpandedGroups] = useState(() => Object.fromEntries(groups.map((group) => [group.id, group.id === activeGroupId])));
  const [pendingProviderCount, setPendingProviderCount] = useState(null);
  const [vendorCountError, setProviderCountError] = useState('');
  const canViewProviderVerifications = hasAdminPermission(authSessionState.user, 'vendors.approve');
  const mobileBreakpoint = customerUser ? 800 : 760;

  useEffect(() => {
    const nextActiveGroupId = groups.find((group) => group.items.some(([itemId]) => itemId === activePage))?.id;
    if (!nextActiveGroupId) return;
    setExpandedGroups((current) => {
      if (Object.keys(current).length === groups.length
        && groups.every((group) => (current[group.id] === true) === (group.id === nextActiveGroupId))) return current;
      return Object.fromEntries(groups.map((group) => [group.id, group.id === nextActiveGroupId]));
    });
  }, [activePage, groups]);

  useEffect(() => {
    if (!/admin/i.test(roleTitle)) return undefined;
    if (authSessionState.status !== 'authenticated') return undefined;
    if (!canViewProviderVerifications) {
      setPendingProviderCount(null);
      setProviderCountError('');
      return undefined;
    }
    const controller = new AbortController();
    api('/admin/vendor-verification?status=pending&page=1&pageSize=1', { signal: controller.signal })
      .then((response) => {
        const count = response?.counts?.pending;
        if (!Number.isFinite(Number(count))) throw new Error('Pending provider application count is unavailable.');
        setPendingProviderCount(Number(count));
        setProviderCountError('');
      })
      .catch((issue) => {
        if (issue.name !== 'AbortError' && !controller.signal.aborted) {
          setPendingProviderCount(null);
          setProviderCountError(issue.message || 'Pending provider application count is unavailable.');
        }
      });
    return () => controller.abort();
  }, [roleTitle, authSessionState.status, canViewProviderVerifications]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape' && window.matchMedia(`(max-width: ${mobileBreakpoint}px)`).matches) onCloseMobile();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileBreakpoint, onCloseMobile]);

  function toggleGroup(group) {
    const shouldExpand = expandedGroups[group.id] === false;
    setExpandedGroups((current) => ({ ...current, [group.id]: shouldExpand }));
  }

  function renderItems(items) {
    return items.map(([id, label, Icon, badgeCount, unavailable = false]) => {
      const baseId = id.slice(id.lastIndexOf(':') + 1);
      const ItemIcon = Icon || dashboardMenuIcons[id] || dashboardMenuIcons[baseId] || LayoutDashboard;
      const accessibleLabel = translate(label, language);
      const unavailableLabel = unavailable ? translate('nav.admin.unavailable', language) : '';
      const unreadCount = Number(badgeCount) || 0;
      const verificationBadge = id === 'vendor-verification' && pendingProviderCount > 0;
      const verificationStatus = id === 'vendor-verification' && vendorCountError ? vendorCountError : '';
      const isActive = activeSidebarPage === id;
      return <button key={id} className={`nav-item ${isActive ? 'active' : ''} ${unavailable ? 'nav-item-unavailable' : ''}`} title={unavailableLabel ? `${accessibleLabel} — ${unavailableLabel}` : verificationStatus || accessibleLabel} data-tooltip={accessibleLabel} aria-label={unavailableLabel ? `${accessibleLabel}. ${unavailableLabel}` : verificationBadge ? `${accessibleLabel}, ${pendingProviderCount} pending applications` : verificationStatus ? `${accessibleLabel}, ${verificationStatus}` : unreadCount ? `${accessibleLabel}, ${unreadCount} unread` : accessibleLabel} aria-disabled={unavailable || undefined} aria-current={isActive ? 'page' : undefined} onClick={() => {
        if (unavailable) return;
        onNavigate(id);
        if (window.matchMedia(`(max-width: ${mobileBreakpoint}px)`).matches) onCloseMobile();
      }}><ItemIcon size={18} aria-hidden={customerUser ? 'true' : undefined} focusable={customerUser ? 'false' : undefined}/><span>{accessibleLabel}</span>{unavailable && <LockKeyhole size={13} aria-hidden="true" />}{unreadCount > 0 && <span className="nav-item-badge" aria-label={`${unreadCount} unread`}>{formatNotificationBadgeCount(unreadCount)}</span>}{verificationBadge && <span className="nav-dot" aria-label={`${pendingProviderCount} pending applications`} title={`${pendingProviderCount} pending applications`}/>}</button>;
    });
  }

  return <aside className={`sidebar role-dashboard-sidebar ${customerUser ? 'customer-sidebar' : ''} ${className} ${mobileOpen ? 'open' : ''}`} aria-label={`${roleTitle} ${translate('nav.dashboard.navigation', language)}`}>
    <div className="sidebar-brand">
      <Logo className="sidebar-brand-logo" size="sm" variant="mono-white" />
      <Logo className="sidebar-brand-symbol" size="xs" variant="icon" />
      <div className="sidebar-brand-copy">
        <strong>{providerUser || customerUser ? 'EH – EventHub' : 'EventHub'}</strong>
        <span>{roleTitle}</span>
      </div>
    </div>
    <nav aria-label={isFlat ? `${roleTitle} navigation` : translate('nav.dashboard.sections', language)}>{isFlat
      ? <div className="sidebar-group-items">{renderItems(groups.flatMap((group) => group.items))}</div>
      : groups.map((group) => {
      const groupLabel = translate(group.label, language);
      const isExpanded = expandedGroups[group.id] !== false;
      const GroupIcon = customerUser || adminUser ? group.icon : null;
      return <div className="nav-group" key={group.id}>
      <button className="nav-group-toggle" type="button" title={groupLabel} data-tooltip={groupLabel} aria-label={`${groupLabel} ${translate('nav.dashboard.navigation', language)}`} aria-expanded={isExpanded} onClick={() => toggleGroup(group)}>{GroupIcon && <GroupIcon className="customer-nav-group-icon" size={16} aria-hidden="true" />}<span>{groupLabel}</span>{GroupIcon && <ChevronDown className="customer-nav-group-chevron" size={14} aria-hidden="true" />}</button>
      {(isExpanded || showAllGroupsWhenCollapsed && collapsed && !mobileOpen) && <div className="sidebar-group-items">{renderItems(group.items)}</div>}
    </div>;
    })}</nav>
    {customerUser && !isFlat && <section className="customer-sidebar-account" aria-label="Customer account">
      <div className="customer-sidebar-profile">
        <ProfilePhotoDisplay user={customerUser}/>
        <div className="customer-sidebar-profile-copy">
          <strong>{customerUser.full_name || customerUser.name || customerUser.email || 'Customer'}</strong>
          <span>Customer account</span>
        </div>
      </div>
      {!hasCustomerLogoutMenuItem && <button className="customer-sidebar-logout" type="button" onClick={onLogout}><LogOut size={17}/><span>{translate('logout', language)}</span></button>}
    </section>}
    {providerUser && <section className="provider-sidebar-account" aria-label="Provider account">
      <div className="provider-sidebar-profile">
        <ProfilePhotoDisplay user={providerUser}/>
        <span>
          <strong>{providerUser.full_name || providerUser.name || providerUser.email || 'EventHub Provider'}</strong>
          <small>Provider</small>
        </span>
      </div>
      <button className="provider-sidebar-logout" type="button" onClick={onLogout}>
        <LogOut size={17}/>
        <span>{translate('logout', language)}</span>
      </button>
    </section>}
  </aside>;
}
const DashboardSidebar = Sidebar;
function AdminSectionNavigation({ activeSlug, onNavigate, user, language }) {
  const section = adminSectionTabs.find(({ items }) => items.some(([slug]) => slug === activeSlug));
  if (!section || section.id === 'providers' || section.items.length < 2) return null;
  const items = filterAdminMenuItems(section.items, user);
  if (items.length < 2) return null;
  return <nav className="dashboard-view-tabs" aria-label={translate(section.label, language)}>
    {items.map(([slug, label]) => <button
      key={slug}
      type="button"
      aria-current={activeSlug === slug ? 'page' : undefined}
      onClick={() => onNavigate(slug)}
    >{translate(label, language)}</button>)}
  </nav>;
}
function navigateBrowserPath(path) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
function toDemoUser(profile) {
  const normalized = normalizeDemoProfile(profile);
  if (!normalized) return null;
  return {
    id: `demo:${normalized.email}`,
    name: normalized.name,
    full_name: normalized.name,
    email: normalized.email,
    role: normalized.role,
    roles: [normalized.role],
    permissions: [],
  };
}

async function api(path, options={}) {
  try {
    const response = await apiClient.request({
      url: path,
      method: options.method || 'GET',
      data: options.body,
      signal: options.signal,
      responseType: options.responseType,
      timeout: options.timeout,
      headers: { ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {}) },
    });
    if (['/platform/login', '/auth/login', '/platform/account/verification/verify'].includes(path)) setPlatformSessionHint();
    if (['/platform/logout', '/auth/logout'].includes(path)) clearPlatformSessionHint();
    if (response.status === 204) return null;
    return response.data === '' || response.data === undefined ? {} : response.data;
  } catch (error) {
    if (axios.isCancel(error)) {
      throw Object.assign(new Error('The request was cancelled.'), { name: 'AbortError' });
    }
    throw error;
  }
}

const authSessionLoader = createAuthSessionLoader({
  getAdminSession: () => api('/auth/me'),
  getPlatformSession: () => api('/platform/me'),
  clearPlatformSession: clearPlatformSessionHint,
});

function useAuthSessionSnapshot() {
  return useSyncExternalStore(
    authSessionLoader.subscribe,
    authSessionLoader.getSnapshot,
    authSessionLoader.getSnapshot,
  );
}

function display(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'boolean' || value === 0 || value === 1 && typeof value === 'number') return String(value);
  return String(value);
}
function Field({field,value,onChange}) {
  const language = useLanguage();
  const [name,label,type,choices] = field;
  const common = { id:name, name, value:value ?? '', onChange:(event)=>onChange(name, event.target.value), required: !label.includes('optional') };
  return <label className="field"><span>{translateText(label, language)}</span>{type === 'textarea' ? <textarea {...common} rows="3" /> : type === 'select' ? <select {...common}>{choices.split(',').map((item)=><option key={item} value={item}>{translateText(item, language)}</option>)}</select> : <input {...common} type={type} step={type==='number'?'0.01':undefined} />}</label>;
}

function resolveApiAssetUrl(path) {
  if (!path || !path.startsWith('/api/')) return path;
  const baseUrl = apiClient.defaults.baseURL;
  if (!baseUrl || baseUrl.startsWith('/')) return path;
  return new URL(path, baseUrl).toString();
}

function oauthStartUrl(provider, intent = 'login', rememberMe = false) {
  return buildOAuthStartUrl(apiClient.defaults.baseURL, provider, intent, { rememberMe });
}

const oauthProviderDetails = {
  google: { nameKey: 'oauthGoogle', labelKey: 'oauthContinueGoogle' },
  microsoft: { nameKey: 'oauthMicrosoft', labelKey: 'oauthContinueMicrosoft' },
};

function OAuthProviderIcon({ provider }) {
  if (provider === 'google') {
    return <svg className="oauth-provider-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z"/>
      <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.2A20 20 0 0 0 24 44Z"/>
      <path fill="#FBBC05" d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.2H5.8a20 20 0 0 0 0 17.6l6.8-5.2Z"/>
      <path fill="#EA4335" d="M24 12c3 0 5.6 1 7.7 3l5.8-5.8C34 5.8 29.5 4 24 4A20 20 0 0 0 5.8 15.2l6.8 5.2C14.2 15.6 18.7 12 24 12Z"/>
    </svg>;
  }
  if (provider === 'microsoft') {
    return <svg className="oauth-provider-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M13 1h10v10H13z" />
      <path fill="#00A4EF" d="M1 13h10v10H1z" />
      <path fill="#FFB900" d="M13 13h10v10H13z" />
    </svg>;
  }
  return null;
}

function OAuthButtons({
  intent = 'login',
  allowedProviders = ['google', 'microsoft'],
  disabledProviders = [],
  labelMode = 'continue',
  rememberMe = false,
}) {
  const language = useLanguage();
  const [busyProvider, setBusyProvider] = useState('');

  function startSignIn(event, provider) {
    if (busyProvider) {
      event.preventDefault();
      return;
    }
    setBusyProvider(provider);
  }

  const visibleProviders = [...new Set([...allowedProviders, ...disabledProviders])]
    .filter((provider) => Object.hasOwn(oauthProviderDetails, provider));
  const buttonLabelKey = (provider) => {
    const details = oauthProviderDetails[provider];
    if (labelMode === 'provider') return details.nameKey;
    return details.labelKey;
  };

  return <div className="oauth-options">
    <div className="oauth-divider"><span>{translate('oauthOrContinue', language)}</span></div>
    {visibleProviders.map((provider) => {
      const busy = busyProvider === provider;
      const unavailable = disabledProviders.includes(provider) || !allowedProviders.includes(provider);
      if (unavailable) {
        return <button
          className="oauth-provider-button is-disabled"
          type="button"
          key={provider}
          disabled
        >
          <OAuthProviderIcon provider={provider} />
          {translate(buttonLabelKey(provider), language)}
        </button>;
      }
      return <a
        className={`oauth-provider-button${busyProvider && !busy ? ' is-disabled' : ''}`}
        href={oauthStartUrl(provider, intent, rememberMe)}
        key={provider}
        aria-disabled={Boolean(busyProvider && !busy)}
        aria-busy={busy}
        aria-label={`${translate(buttonLabelKey(provider), language)}${busy ? ` — ${translate('oauthConnecting', language)}` : ''}`}
        tabIndex={busyProvider && !busy ? -1 : undefined}
        onClick={(event) => startSignIn(event, provider)}
      >
        {busy
          ? <><span className="oauth-loading-spinner" aria-hidden="true" />{translate('oauthConnecting', language)}</>
          : <><OAuthProviderIcon provider={provider} />{translate(buttonLabelKey(provider), language)}</>}
      </a>;
    })}
  </div>;
}

function oauthNoticeFromPath(path, language) {
  const params = new URLSearchParams(String(path).split('?')[1] || '');
  const status = params.get('oauth');
  if (status === 'success') return translate('oauthSignInSuccess', language);
  if (status === 'linked') return translate('oauthLinkSuccess', language);
  if (status === 'link_required') {
    return translate(String(path).split('?')[0] === '/admin/login'
      ? 'oauthAdminLinkRequired'
      : 'oauthAccountLinkRequired', language);
  }
  if (status === 'registration_required') return translate('oauthRegistrationRequired', language);
  if (status !== 'error') return '';
  const messages = {
    cancelled: 'oauthCancelled',
    invalid_state: 'oauthTryAgain',
    invalid_identity: 'oauthIdentityInvalid',
    email_verification_required: 'oauthVerifiedEmailRequired',
    account_conflict: 'oauthAccountConflict',
    admin_login_required: 'oauthAdminLoginRequired',
    registration_disabled: 'oauthRegistrationDisabled',
    provider_unavailable: 'oauthProviderUnavailable',
    admin_account_not_found: 'oauthAdminAccountNotFound',
    frontend_unavailable: 'oauthFrontendUnavailable',
    session_expired: 'oauthSessionExpired',
    account_unavailable: 'oauthAccountUnavailable',
  };
  if (params.get('reason') === 'provider_not_configured') {
    const key = params.get('provider') === 'google'
      ? 'oauthGoogleUnavailableOnClick'
      : params.get('provider') === 'microsoft'
        ? 'oauthMicrosoftUnavailableOnClick'
        : 'oauthProviderUnavailable';
    return translate(key, language);
  }
  return translate(messages[params.get('reason')] || 'oauthTryAgain', language);
}

function Modal({title,children,onClose,onSubmit,busy,submitLabel='Save',cancelLabel='Cancel',closeLabel='Close',danger=false}) {
  return <div className="overlay" onMouseDown={(event)=>event.target===event.currentTarget && !busy && onClose()}><form className="modal" onSubmit={onSubmit}><div className="modal-head"><h2>{title}</h2><button className="icon-button" type="button" onClick={onClose} aria-label={closeLabel}><X size={18}/></button></div><div className="modal-body">{children}</div><div className="modal-foot"><button className="button secondary" type="button" onClick={onClose} disabled={busy}>{cancelLabel}</button><button className={`button ${danger?'danger':''}`} disabled={busy}>{busy?'Saving…':submitLabel}</button></div></form></div>;
}

const PUBLIC_NOTIFICATION_ENDPOINTS = {
  admin: '/admin/notifications?page=1&pageSize=8',
  customer: '/customer/notifications',
  provider: '/platform/notifications',
  organizer: '/platform/organizer/notifications',
  vendor: '/vendor/notifications',
};
function isUnreadNotification(item) {
  return !(item.read || item.status === 'read');
}

const ROUTE_LABELS = {
  '/': 'Home',
  '/events': 'Events',
  '/vendors': 'Find Providers',
  '/services': 'Services',
  '/categories': 'Categories',
  '/about': 'About',
  '/contact': 'Contact',
  '/login': 'Login',
  '/register': 'Register',
  '/forgot-password': 'Reset Password',
  '/privacy': 'Privacy Policy',
  '/terms': 'Terms and Conditions',
  '/service-categories': 'Service Categories',
  '/cookie-policy': 'Cookie Policy',
  '/refund-policy': 'Refund Policy',
  '/help': 'Help Center',
};

function SessionStatusNotice({ sessionState, sessionMode }) {
  const [retryReady, setRetryReady] = useState(() => !sessionState.retryAt || sessionState.retryAt <= Date.now());

  useEffect(() => {
    if (!sessionState.retryAt) {
      setRetryReady(true);
      return undefined;
    }
    const delay = sessionState.retryAt - Date.now();
    if (delay <= 0) {
      setRetryReady(true);
      return undefined;
    }
    setRetryReady(false);
    const timer = window.setTimeout(() => setRetryReady(true), delay);
    return () => window.clearTimeout(timer);
  }, [sessionState.retryAt]);

  return <div className={`auth-session-notice alert ${sessionState.status === 'rate-limited' ? 'warning' : 'error'}`} role="alert">
    <span>{sessionState.message}</span>
    <button className="text-link" type="button" disabled={!retryReady} onClick={() => { void authSessionLoader.load({ force: true, mode: sessionMode }); }}>Retry session check</button>
  </div>;
}

function SessionRecoveryPage({ sessionState, sessionMode }) {
  const waking = sessionState.status === 'waking';
  return <main className="login-wrap"><section className="login-card">
    <AuthBrand />
    <h1>{waking ? 'Server is waking up' : 'Session verification unavailable'}</h1>
    <p className="muted">{waking
      ? 'The database is starting after inactivity. Your session has not been cleared; wait a moment and retry.'
      : 'We could not verify your account. Your public browsing remains available; retry before opening a protected workspace.'}</p>
    <SessionStatusNotice sessionState={sessionState} sessionMode={sessionMode}/>
    <a className="auth-home-link" href="/">Back to Home</a>
  </section></main>;
}

function AppHeader({ user, currentPath, onNavigate, onLogout, onOpenLogin, onOpenRegister, onContactInfoChange }) {
  const language = useLanguage();
  const authSessionState = useAuthSessionSnapshot();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationItems, setNotificationItems] = useState([]);
  const [notificationUnreadTotal, setNotificationUnreadTotal] = useState(null);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [notificationActionError, setNotificationActionError] = useState('');
  const [notificationRetry, setNotificationRetry] = useState(0);
  const notificationErrorRef = useRef(false);
  const notificationRefreshTimerRef = useRef(null);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [socketStatus, setSocketStatus] = useState('disconnected');
  const [siteContactInfo, setSiteContactInfo] = useState(buildContactInfo());
  const [contactInfoLoading, setContactInfoLoading] = useState(true);
  const [contactInfoError, setContactInfoError] = useState(false);
  const [contactInfoRetry, setContactInfoRetry] = useState(0);
  const isAuthenticated = Boolean(user);
  const routePath = currentPath.split('?')[0];
  const accountMenuRef = useRef(null);
  const mobileAccountMenuRef = useRef(null);
  const headerToolsRef = useRef(null);
  const role = String(user?.role || 'customer').toLowerCase();
  const canViewAdminNotifications = role !== 'admin' || hasAdminPermission(user, 'notifications.view');
  const canManageAdminNotifications = role !== 'admin' || hasAdminPermission(user, 'notifications.manage');
  const notificationEndpoint = isAuthenticated && authSessionState.status === 'authenticated'
    && canViewAdminNotifications
    ? PUBLIC_NOTIFICATION_ENDPOINTS[role]
    : null;
  const notificationBasePath = notificationEndpoint?.split('?')[0];
  const unreadCount = notificationUnreadTotal ?? notificationItems.filter(isUnreadNotification).length;
  const dashboardPath = dashboardPathForRole(role);
  const mainRole = mainRoleForRole(role);
  const profilePath = role === 'admin'
    ? '/admin/profile'
    : `${dashboardPath}?view=${role === 'provider' && user?.vendorProfile ? 'account' : 'profile'}`;
  const accountSettingsPath = role === 'admin' ? adminPathForSlug('account-settings') : profilePath;
  const displayName = user?.name || user?.full_name || user?.email || 'EventHub User';

  function renderAuthActions(menuRef) {
    if (!isAuthenticated) {
      return <div className="public-auth-actions">
        <button type="button" className="public-login-button" onClick={onOpenLogin}>{translate('login', language)}</button>
        <button type="button" className="public-register-button" onClick={onOpenRegister}>{translate('register', language)}</button>
      </div>;
    }

    return <details className="public-account" ref={menuRef}>
      <summary className="public-account-trigger" aria-label={`${displayName}, ${translate(`${role}Dashboard`, language)}. ${translate('accountControl', language)}`}>
        <span className="public-account-avatar" aria-hidden="true">{displayName.trim().charAt(0).toUpperCase()}</span>
        <span className="public-account-copy"><strong>{displayName}</strong><small>{translate(`${mainRole}Dashboard`, language)}</small></span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="public-account-menu">
        {role !== 'admin' && !DEMO_AUTH_ENABLED && <button type="button" onClick={() => { menuRef.current.open = false; onNavigate('/ai-chat'); }}>{translate('aiChatAssistant', language)}</button>}
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(dashboardPath); }}>{translate('goToDashboard', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(accountSettingsPath); }}>{translate('accountSettings', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(profilePath); }}>{translate('profile', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onLogout(); }}>{translate('signOut', language)}</button>
      </div>
    </details>;
  }

  useEffect(() => {
    const controller = new AbortController();
    setContactInfoLoading(true);
    setContactInfoError(false);
    api('/contact', { signal: controller.signal })
      .then((response) => {
        if (!response?.data?.contact || typeof response.data.contact !== 'object') {
          throw new Error('Public contact settings returned an invalid response.');
        }
        const contactInfo = buildContactInfo(response.data.contact);
        setSiteContactInfo(contactInfo);
        onContactInfoChange?.(contactInfo);
        setContactInfoError(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setContactInfoError(true);
        console.error('Public contact settings could not be loaded:', error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setContactInfoLoading(false);
      });
    return () => controller.abort();
  }, [contactInfoRetry, onContactInfoChange]);

  useEffect(() => {
    if (!notificationEndpoint) {
      setNotificationItems([]);
      setNotificationUnreadTotal(null);
      setNotificationLoading(false);
      setNotificationError('');
      setNotificationsOpen(false);
      return undefined;
    }

    const controller = new AbortController();
    setNotificationUnreadTotal(null);
    setNotificationLoading(true);
    setNotificationError('');
    notificationErrorRef.current = false;
    api(notificationEndpoint, { signal: controller.signal })
      .then((response) => {
        if (!Array.isArray(response?.data)) throw new Error('Notifications could not be loaded because the response was invalid.');
        setNotificationItems(response.data);
        const unreadTotal = Number.isFinite(response.unreadCount)
          ? response.unreadCount
          : response.data.filter(isUnreadNotification).length;
        setNotificationUnreadTotal(Math.max(0, Number(unreadTotal)));
      })
      .catch((error) => {
        if (error.name === 'AbortError') return;
        notificationErrorRef.current = true;
        setNotificationError(error.message || 'Notifications could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setNotificationLoading(false);
      });

    return () => controller.abort();
  }, [notificationEndpoint, notificationRetry, role]);

  useEffect(() => {
    if (!notificationEndpoint || authSessionState.status !== 'authenticated') {
      setSocketStatus('disconnected');
      return undefined;
    }
    let origin;
    try {
      origin = new URL(apiClient.defaults.baseURL || window.location.origin, window.location.origin).origin;
    } catch {
      setSocketStatus('unavailable');
      return undefined;
    }
    const socket = io(origin, {
      withCredentials: true,
      reconnection: true,
      reconnectionDelayMax: 5000,
    });
    setSocketStatus('connecting');
    socket.on('connect', () => setSocketStatus('connected'));
    socket.on('disconnect', () => setSocketStatus('connecting'));
    socket.on('connect_error', () => setSocketStatus('unavailable'));
    socket.on('notification:new', () => {
      if (notificationErrorRef.current || notificationRefreshTimerRef.current !== null) return;
      notificationRefreshTimerRef.current = window.setTimeout(() => {
        notificationRefreshTimerRef.current = null;
        if (!notificationErrorRef.current) {
          setNotificationRetry((retry) => retry + 1);
        }
      }, 250);
    });
    return () => {
      if (notificationRefreshTimerRef.current !== null) {
        window.clearTimeout(notificationRefreshTimerRef.current);
        notificationRefreshTimerRef.current = null;
      }
      socket.disconnect();
      setSocketStatus('disconnected');
    };
  }, [authSessionState.status, notificationEndpoint, role, user?.id]);

  function retryNotifications() {
    notificationErrorRef.current = false;
    if (notificationRefreshTimerRef.current !== null) {
      window.clearTimeout(notificationRefreshTimerRef.current);
      notificationRefreshTimerRef.current = null;
    }
    setNotificationRetry((retry) => retry + 1);
  }

  useEffect(() => {
    function handlePointerDown(event) {
      if (!headerToolsRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  async function markNotificationRead(notification) {
    if (!notificationBasePath || notificationBusy || !canManageAdminNotifications) return;
    setNotificationBusy(true);
    setNotificationActionError('');
    try {
      await api(`${notificationBasePath}/${notification.id}/read`, { method: 'POST' });
      setNotificationItems((items) => items.map((item) => item.id === notification.id
        ? { ...item, read: true, status: 'read' }
        : item));
      if (isUnreadNotification(notification)) {
        setNotificationUnreadTotal((count) => count === null ? null : Math.max(0, count - 1));
      }
    } catch (error) {
      setNotificationActionError(error.message || translate('notificationUpdateFailed', language));
    } finally {
      setNotificationBusy(false);
    }
  }

  async function markAllNotificationsRead() {
    if (!notificationBasePath || notificationBusy || !canManageAdminNotifications) return;
    setNotificationBusy(true);
    setNotificationActionError('');
    try {
      await api(`${notificationBasePath}/read-all`, { method: 'POST' });
      setNotificationItems((items) => items.map((item) => ({ ...item, read: true, status: 'read' })));
      setNotificationUnreadTotal(0);
    } catch (error) {
      setNotificationActionError(error.message || translate('notificationUpdateFailed', language));
    } finally {
      setNotificationBusy(false);
    }
  }

  function viewAllNotifications() {
    setNotificationsOpen(false);
    onNavigate(role === 'admin' ? '/admin/notifications' : `${dashboardPath}?view=notifications`);
  }

  return <Header>
    <a className="skip-to-content" href="#main-content">{translate('skipToContent', language)}</a>
    <ContactTopBar
      contactInfo={siteContactInfo}
      contactLoading={contactInfoLoading}
      contactError={contactInfoError}
      onRetryContact={() => setContactInfoRetry((retry) => retry + 1)}
    >
      <ThemeToggle />
      <LanguageSelector user={user} showIcon={false} />
    </ContactTopBar>
    <header className="site-header">
      <div className="site-header-inner">
        <div className="site-brand-lockup">
          <BrandLogo
            className="site-brand"
            size="clamp(76px, 7vw, 96px)"
            linkTo="/"
            onClick={(event) => { event.preventDefault(); onNavigate('/'); }}
          />
          <span className="site-brand-tagline">{translate('eventHubTagline', language)}</span>
        </div>
        <PublicNavigation
          currentPath={currentPath}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={closeMobileMenu}
          onNavigate={onNavigate}
          contactInfo={siteContactInfo}
          contactSettingsLoading={contactInfoLoading}
          contactSettingsError={contactInfoError}
          onRetryContact={() => setContactInfoRetry((retry) => retry + 1)}
          mobileActions={renderAuthActions(mobileAccountMenuRef)}
        />
        <div className="header-actions public-header-actions">
          <div className="public-header-tools" ref={headerToolsRef}>
            {notificationEndpoint && <div className="public-notification-anchor">
              <button type="button" className="public-header-icon-button public-notification-toggle" aria-label={`${translate('notifications', language)}${unreadCount ? `, ${unreadCount} ${translate('unread', language)}` : ''}`} title={translate('notifications', language)} aria-expanded={notificationsOpen} aria-controls="header-notifications-panel" onClick={() => setNotificationsOpen((open) => !open)}><Bell size={19} aria-hidden="true"/>{unreadCount > 0 && <span className="notification-count" aria-label={`${unreadCount} ${translate('unread', language)}`}>{formatNotificationBadgeCount(unreadCount)}</span>}</button>
              {notificationsOpen && <section id="header-notifications-panel" className="public-notification-panel" aria-label={translate('notifications', language)} aria-live="polite">
                <div className="public-notification-heading">
                  <div><strong>{translate('notifications', language)}</strong><span>{unreadCount ? `${unreadCount} ${translate('unread', language)}` : translate('allCaughtUp', language)}</span><small className={`notification-connection-status is-${socketStatus}`}>{translate(`socketStatus${socketStatus.charAt(0).toUpperCase()}${socketStatus.slice(1)}`, language)}</small></div>
                  {unreadCount > 0 && canManageAdminNotifications && <button type="button" onClick={markAllNotificationsRead} disabled={notificationBusy}>{translate('markAllAsRead', language)}</button>}
                </div>
                {notificationLoading ? <div className="public-notification-empty" role="status">{translate('notificationsLoading', language)}</div>
                  : notificationError ? <div className="public-notification-error"><span>{notificationError}</span><button type="button" onClick={retryNotifications}>{translate('retry', language)}</button></div>
                    : notificationItems.length ? <ul>{notificationItems.slice(0, 8).map((item) => <li key={item.id} className={isUnreadNotification(item) ? 'unread' : ''}>
                      <strong>{item.title}</strong><p>{item.message}</p>
                      {(item.createdAt || item.created_at) && <time dateTime={item.createdAt || item.created_at}>{new Date(item.createdAt || item.created_at).toLocaleString()}</time>}
                      {isUnreadNotification(item) && canManageAdminNotifications && <button type="button" onClick={() => markNotificationRead(item)} disabled={notificationBusy}>{translate('markAsRead', language)}</button>}
                    </li>)}</ul> : <div className="public-notification-empty">{translate('allCaughtUp', language)}</div>}
                {notificationActionError && <div className="public-notification-error" role="alert">{translate('notificationUpdateFailed', language)} {notificationActionError}</div>}
                <div className="public-notification-footer"><button type="button" onClick={viewAllNotifications}>{translate('viewAllNotifications', language)}</button></div>
              </section>}
            </div>}
          </div>
          <div className="public-header-auth-desktop">{renderAuthActions(accountMenuRef)}</div>
        </div>
        <button
          type="button"
          className="mobile-nav-toggle"
          aria-label={translate(mobileMenuOpen ? 'closeMenu' : 'openMenu', language)}
          aria-expanded={mobileMenuOpen}
          aria-controls="public-primary-navigation"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >{mobileMenuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}</button>
      </div>
    </header>
    {['error', 'rate-limited', 'waking'].includes(authSessionState.status) && <SessionStatusNotice sessionState={authSessionState} />}
  </Header>;
}

function LanguageFlag({ language }) {
  if (language === 'en') {
    return <svg className="language-picker-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
      <rect width="60" height="30" fill="#012169" />
      <path d="M0 0 60 30M60 0 0 30" stroke="#fff" strokeWidth="6" />
      <path d="M0 0 60 30M60 0 0 30" stroke="#c8102e" strokeWidth="2" />
      <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
      <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
    </svg>;
  }

  return <svg className="language-picker-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
    <rect width="60" height="10" fill="#078930" />
    <rect y="10" width="60" height="10" fill="#fcdd09" />
    <rect y="20" width="60" height="10" fill="#da121a" />
    <circle cx="30" cy="15" r="6" fill="#0f47af" />
    <path d="M30 9v12m-5-6h10m-8.5-4.2 7 8.4m0-8.4-7 8.4" stroke="#fcdd09" strokeWidth=".45" />
    <path d="m30 10.1 1.4 3.1 3.4.3-2.6 2.2.8 3.3-3-1.7-3 1.7.8-3.3-2.6-2.2 3.4-.3z" fill="#fcdd09" />
  </svg>;
}

function LanguageSelector({ user, isAdmin = false, showIcon = true }) {
  const language = useLanguage();
  const selectorId = useId();
  const [savingPreference, setSavingPreference] = useState(false);
  async function changeLanguage(event) {
    const nextLanguage = event.target.value;
    setLanguage(nextLanguage);
    if (!user || DEMO_AUTH_ENABLED) return;
    const roles = Array.isArray(user.roles) ? user.roles : String(user.roles || '').split(',');
    const adminAccount = isAdmin || user.role === 'admin' || roles.some((roleName) => roleName.trim().toLowerCase() === 'admin');
    const endpoint = adminAccount ? '/admin/profile/language' : '/platform/preferences/language';
    setSavingPreference(true);
    try {
      await api(endpoint, {
        method: 'PATCH',
        body: JSON.stringify({ language: nextLanguage }),
      });
    } catch {
      if (import.meta.env.DEV) {
        console.warn('Could not save language preference to the backend; keeping the local selection.');
      }
    } finally {
      setSavingPreference(false);
    }
  }

  return <span className="language-picker-wrap">
    <label className="language-picker" htmlFor={selectorId}>
      <span className="visually-hidden">{translate('languageLabel', language)}</span>
      <LanguageFlag language={language} />
      {showIcon && <Languages size={16} aria-hidden="true" />}
      <select id={selectorId} name="language" value={language} aria-label={translate('languageLabel', language)} onChange={changeLanguage} disabled={savingPreference}>
        <option value="en">English</option>
        <option value="am">አማርኛ</option>
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </label>
  </span>;
}

function ThemeToggle() {
  const language = useLanguage();
  const theme = useTheme();
  const nextTheme = theme === 'light' ? 'dark' : 'light';
  return <button type="button" className="theme-toggle" aria-label={translate(theme === 'light' ? 'switchToDarkMode' : 'switchToLightMode', language)} title={translate(theme === 'light' ? 'switchToDarkMode' : 'switchToLightMode', language)} aria-pressed={theme === 'dark'} onClick={() => setTheme(nextTheme)}>
    {theme === 'light' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
  </button>;
}

function ProfilePhotoDisplay({ user, isAdmin = false }) {
  const language = useLanguage();
  const [photoUrl, setPhotoUrl] = useState('');
  const roleNames = Array.isArray(user.roles) ? user.roles.join(' ').toLowerCase() : String(user.roles || '').toLowerCase();
  const endpoint = isAdmin || user.role === 'admin' || /admin/i.test(roleNames)
    ? '/admin/profile/photo'
    : '/platform/profile/photo';
  const name = user.full_name || user.name || user.email || 'EventHub User';
  const authSessionState = useAuthSessionSnapshot();

  useEffect(() => {
    if (authSessionState.status !== 'authenticated') return undefined;
    let active = true;
    let objectUrl = '';
    setPhotoUrl('');
    api(endpoint, { responseType: 'blob' })
      .then((photo) => {
        if (!active || !photo?.size) return;
        objectUrl = URL.createObjectURL(photo);
        setPhotoUrl(objectUrl);
      })
      .catch((issue) => {
        if (active) console.error('Profile photo could not be loaded:', issue.message);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [authSessionState.status, endpoint, user.id, user.email, user.profilePhotoVersion]);

  return <div className="profile-avatar" aria-label={translate('profilePhoto', language)}>
    {photoUrl ? <img src={photoUrl} alt={`${name}'s profile`} /> : name.trim().charAt(0).toUpperCase() || <UserRound size={20}/>}
  </div>;
}

function Navbar({
  user,
  onLogout,
  onToggleSidebar,
  onUserChange,
  onNavigate,
  onCustomerSearch,
  onProviderSearch,
  sidebarExpanded,
  isAdmin = false,
  isProvider = false,
  providerWorkspace = 'events',
  isCustomer = false,
  showGlobalSearch = false,
}) {
  const language = useLanguage();
  const authSessionState = useAuthSessionSnapshot();
  const [activePanel, setActivePanel] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [globalSearchStatus, setGlobalSearchStatus] = useState('');
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const [avatar, setAvatar] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoSaving, setPhotoSaving] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [photoSuccess, setPhotoSuccess] = useState('');
  const headerRef = useRef(null);
  const photoButtonRef = useRef(null);
  const profileMenuRef = useRef(null);
  const closePhotoButtonRef = useRef(null);
  const photoInputRef = useRef(null);
  const avatarObjectUrlRef = useRef('');
  const previewObjectUrlRef = useRef('');
  const role = user.role || 'customer';
  const roleLabel = translate(`${mainRoleForRole(role)}Dashboard`, language);
  const name = user.full_name || user.name || user.email || 'EventHub User';
  const accountRole = String(user.role || (Array.isArray(user.roles) ? user.roles[0] : user.roles) || '');
  const accountRoleLabel = accountRole
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
  const roleNames = Array.isArray(user.roles) ? user.roles.join(' ').toLowerCase() : String(user.roles || '').toLowerCase();
  const photoEndpoint = isAdmin || user.role === 'admin' || /admin/i.test(roleNames)
    ? '/admin/profile/photo'
    : '/platform/profile/photo';
  const providerNotificationsEndpoint = providerWorkspace === 'services'
    ? '/vendor/notifications'
    : '/platform/organizer/notifications';
  const hasServerNotifications = isAdmin
    ? hasAdminPermission(user, 'notifications.view')
    : isProvider || isCustomer;
  const canManageServerNotifications = !isAdmin || hasAdminPermission(user, 'notifications.manage');
  const localNotifications = [
    { id: 'booking', title: 'Booking update', message: 'Your recent booking activity is ready to review.', unread: true },
    { id: 'profile', title: 'Profile reminder', message: 'Keep your account details up to date.', unread: true },
    { id: 'welcome', title: 'Welcome to EventHub', message: 'Explore your dashboard and discover what you can do.', unread: false },
  ];
  const [items, setItems] = useState(() => hasServerNotifications ? [] : localNotifications);
  const [serverUnreadCount, setServerUnreadCount] = useState(null);
  const [notificationLoading, setNotificationLoading] = useState(hasServerNotifications);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const unreadCount = serverUnreadCount ?? items.filter((item) => item.unread).length;

  const loadAdminNotifications = useCallback(async () => {
    if (!hasServerNotifications) return;
    setNotificationLoading(true);
    setNotificationError('');
    try {
      const endpoint = isAdmin
        ? '/admin/notifications?page=1&pageSize=5&sortBy=created_at&sortDirection=desc'
        : isProvider ? providerNotificationsEndpoint : '/customer/notifications';
      const response = await api(endpoint);
      setItems((response.data || []).map((item) => ({ ...item, unread: !item.read })));
      setServerUnreadCount(isAdmin && Number.isFinite(Number(response.unreadCount))
        ? Number(response.unreadCount)
        : null);
    } catch (issue) {
      setNotificationError(issue.message || 'Notifications could not be loaded.');
    } finally {
      setNotificationLoading(false);
    }
  }, [hasServerNotifications, isAdmin, isProvider, providerNotificationsEndpoint]);

  useEffect(() => {
    if (hasServerNotifications) loadAdminNotifications();
  }, [hasServerNotifications, loadAdminNotifications]);

  async function markNotificationRead(item) {
    if (!item.unread) return;
    if (isAdmin && !canManageServerNotifications) return;
    if (!hasServerNotifications) {
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, unread: false } : entry));
      return;
    }
    setNotificationBusy(true);
    setNotificationError('');
    try {
      const endpoint = isAdmin
        ? `/admin/notifications/${item.id}/read`
        : isProvider ? `${providerNotificationsEndpoint}/${item.id}/read`
          : `/customer/notifications/${item.id}/read`;
      await api(endpoint, { method: 'POST' });
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, unread: false } : entry));
      setServerUnreadCount((current) => current === null ? null : Math.max(0, current - 1));
    } catch (issue) {
      setNotificationError(issue.message || 'The notification could not be marked as read.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function markAllNotificationsRead() {
    if (isAdmin && !canManageServerNotifications) return;
    if (!hasServerNotifications) {
      setItems((current) => current.map((item) => ({ ...item, unread: false })));
      return;
    }
    setNotificationBusy(true);
    setNotificationError('');
    try {
      const endpoint = isAdmin ? '/admin/notifications/read-all'
        : isProvider ? `${providerNotificationsEndpoint}/read-all` : '/customer/notifications/read-all';
      await api(endpoint, { method: 'POST' });
      setItems((current) => current.map((item) => ({ ...item, unread: false })));
      setServerUnreadCount(hasServerNotifications ? 0 : null);
    } catch (issue) {
      setNotificationError(issue.message || 'Notifications could not be marked as read.');
    } finally {
      setNotificationBusy(false);
    }
  }

  function updateAvatar(url, ownsObjectUrl = false, refreshProfileViews = false) {
    if (avatarObjectUrlRef.current && avatarObjectUrlRef.current !== url) {
      URL.revokeObjectURL(avatarObjectUrlRef.current);
    }
    avatarObjectUrlRef.current = ownsObjectUrl ? url : '';
    setAvatar(url);
    onUserChange?.((current) => current ? {
      ...current,
      profilePhotoUrl: url,
      ...(refreshProfileViews ? { profilePhotoVersion: Date.now() } : {}),
    } : current);
  }

  function discardPhotoPreview() {
    if (previewObjectUrlRef.current && previewObjectUrlRef.current !== avatarObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
    }
    previewObjectUrlRef.current = '';
    setPreviewUrl('');
    setSelectedPhoto(null);
  }

  useEffect(() => {
    try {
      window.localStorage.removeItem(`eventhub-demo-avatar:${user.email}`);
    } catch (issue) {
      console.error('Legacy browser-stored profile photo could not be removed:', issue);
    }
  }, [user.email]);

  useEffect(() => {
    if (authSessionState.status !== 'authenticated') return undefined;
    let active = true;
    let loadedUrl = '';
    setPhotoLoading(true);
    setPhotoError('');
    api(photoEndpoint, { responseType: 'blob' })
      .then((photo) => {
        if (!active) return;
        if (!photo?.size) {
          updateAvatar('');
          return;
        }
        loadedUrl = URL.createObjectURL(photo);
        updateAvatar(loadedUrl, true);
      })
      .catch((issue) => {
        if (active) setPhotoError(issue.message || translate('photoLoadError', language));
      })
      .finally(() => {
        if (active) setPhotoLoading(false);
      });
    return () => {
      active = false;
      if (loadedUrl) {
        URL.revokeObjectURL(loadedUrl);
        if (avatarObjectUrlRef.current === loadedUrl) avatarObjectUrlRef.current = '';
      }
    };
  }, [authSessionState.status, photoEndpoint, user.id, user.email, user.profilePhotoVersion]);

  useEffect(() => {
    function handlePointerDown(event) {
      if (!headerRef.current?.contains(event.target)
        || activePanel === 'profile'
          && !profileMenuRef.current?.contains(event.target)
          && !photoButtonRef.current?.contains(event.target)) {
        setActivePanel('');
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (activePanel === 'profile') photoButtonRef.current?.focus();
        setActivePanel('');
        setViewingPhoto(false);
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activePanel]);

  useEffect(() => {
    if (activePanel !== 'profile') return undefined;
    const menuItems = [...(profileMenuRef.current?.querySelectorAll('[role="menuitem"]') || [])];
    menuItems[0]?.focus();

    function handleMenuKeyDown(event) {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !menuItems.length) return;
      event.preventDefault();
      const currentIndex = menuItems.indexOf(document.activeElement);
      if (event.key === 'Home') {
        menuItems[0].focus();
        return;
      }
      if (event.key === 'End') {
        menuItems[menuItems.length - 1].focus();
        return;
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = (currentIndex + direction + menuItems.length) % menuItems.length;
      menuItems[nextIndex]?.focus();
    }

    document.addEventListener('keydown', handleMenuKeyDown);
    return () => document.removeEventListener('keydown', handleMenuKeyDown);
  }, [activePanel]);

  useEffect(() => {
    if (!viewingPhoto) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closePhotoButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      photoButtonRef.current?.focus();
    };
  }, [viewingPhoto]);

  function chooseProfilePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      discardPhotoPreview();
      setPhotoError(translate('photoInvalidType', language));
      setPhotoSuccess('');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      discardPhotoPreview();
      setPhotoError(translate('photoTooLarge', language));
      setPhotoSuccess('');
      return;
    }
    if (previewObjectUrlRef.current && previewObjectUrlRef.current !== avatarObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
    }
    const nextPreview = URL.createObjectURL(file);
    previewObjectUrlRef.current = nextPreview;
    setSelectedPhoto(file);
    setPreviewUrl(nextPreview);
    setPhotoError('');
    setPhotoSuccess('');
  }

  async function uploadProfilePhoto() {
    if (!selectedPhoto) return;
    setPhotoSaving(true);
    setPhotoError('');
    setPhotoSuccess('');
    try {
      await api(photoEndpoint, {
        method: 'PUT',
        body: selectedPhoto,
        headers: { 'Content-Type': selectedPhoto.type },
      });
      const savedPreview = previewObjectUrlRef.current;
      previewObjectUrlRef.current = '';
      updateAvatar(savedPreview, true, true);
      setPreviewUrl('');
      setSelectedPhoto(null);
      setPhotoSuccess(translate(DEMO_AUTH_ENABLED ? 'demoPhotoSaved' : 'photoSaved', language));
    } catch (issue) {
      setPhotoError(issue.message || translate('photoUploadError', language));
    } finally {
      setPhotoSaving(false);
    }
  }

  async function removeProfilePhoto() {
    setPhotoSaving(true);
    setPhotoError('');
    setPhotoSuccess('');
    try {
      await api(photoEndpoint, { method: 'DELETE' });
      discardPhotoPreview();
      updateAvatar('', false, true);
      setPhotoSuccess(translate(DEMO_AUTH_ENABLED ? 'demoPhotoRemoved' : 'photoRemoved', language));
    } catch (issue) {
      setPhotoError(issue.message || translate('photoUploadError', language));
    } finally {
      setPhotoSaving(false);
    }
  }

  function closeProfilePhoto() {
    discardPhotoPreview();
    setViewingPhoto(false);
  }

  function submitGlobalSearch(event) {
    event.preventDefault();
    if (isAdmin) {
      if (globalSearch.trim()) onNavigate?.('users');
      setGlobalSearch('');
      return;
    }
    if (isProvider) {
      const query = globalSearch.trim();
      if (!query) {
        setGlobalSearchStatus('Enter a provider module to search.');
        return;
      }
      if (!onProviderSearch?.(query)) {
        setGlobalSearchStatus('No matching modules are available to your account.');
        return;
      }
      setGlobalSearch('');
      setGlobalSearchStatus('');
      return;
    }
    if (isCustomer && onCustomerSearch) {
      onCustomerSearch(globalSearch.trim());
      setGlobalSearch('');
      return;
    }
    const params = new URLSearchParams();
    params.set('view', 'services');
    const query = globalSearch.trim();
    if (query) params.set('q', query);
    navigateBrowserPath(`${dashboardPathForRole('customer')}?${params.toString()}`);
    onNavigate?.('services');
    setGlobalSearch('');
  }

  return <header className={`dashboard-header ${sidebarExpanded ? 'sidebar-expanded' : ''}`} ref={headerRef}>
    <div className={`dashboard-header-start${isCustomer ? ' customer-header-start' : ''}`}>
      <button className="icon-button dashboard-sidebar-toggle" type="button" onClick={onToggleSidebar} aria-label={translate(sidebarExpanded ? 'nav.admin.collapseSidebar' : 'nav.admin.expandSidebar', language)} aria-expanded={sidebarExpanded} title={translate(sidebarExpanded ? 'nav.admin.collapseSidebar' : 'nav.admin.expandSidebar', language)}>{sidebarExpanded ? <PanelLeftClose size={19}/> : <PanelLeftOpen size={19}/>}</button>
    </div>
    {(isProvider || isCustomer || (isAdmin && showGlobalSearch)) && <form className={`dashboard-global-search${isProvider ? ' provider-module-search' : ''}`} role="search" onSubmit={submitGlobalSearch}>
      <Search size={16} aria-hidden="true"/>
      <input type="search" maxLength="120" value={globalSearch} onChange={(event) => { setGlobalSearch(event.target.value); setGlobalSearchStatus(''); }} aria-label={isProvider ? 'Search provider modules' : isAdmin ? 'Search dashboard' : 'Search events, vendors, or services'} placeholder={isProvider ? 'Search your modules' : isAdmin ? 'Search users, providers, or events' : 'Search events, vendors, or services'}/>
      <button type="submit" aria-label="Submit search"><ArrowRight size={16}/></button>
      {isProvider && globalSearchStatus && <span className="dashboard-search-feedback" role="status">{globalSearchStatus}</span>}
    </form>}
    <div className="dashboard-header-actions">
      {!isAdmin && !isCustomer && <LanguageSelector user={user}/>}
      {!isCustomer && <ThemeToggle/>}
      {(!isAdmin || hasAdminPermission(user, 'notifications.view')) && <div className="dashboard-popover-anchor">
        <button className="icon-button notification-toggle" type="button" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread notifications` : ''}`} aria-expanded={activePanel === 'notifications'} onClick={() => { const opening = activePanel !== 'notifications'; setActivePanel(opening ? 'notifications' : ''); if (opening && hasServerNotifications) loadAdminNotifications(); }}><Bell size={19}/>{unreadCount > 0 && <span className="notification-count" aria-label={`${unreadCount} unread notifications`}>{formatNotificationBadgeCount(unreadCount)}</span>}</button>
        {activePanel === 'notifications' && <section className="dashboard-popover notification-popover" aria-label="Notifications">
          <div className="popover-heading"><div><strong>Notifications</strong><span>{unreadCount ? `${unreadCount} unread` : 'All caught up'}</span></div>{canManageServerNotifications && <button className="text-action" type="button" onClick={markAllNotificationsRead} disabled={!unreadCount || notificationBusy}>Mark all read</button>}</div>
          {notificationError && <div className="alert error" role="alert">{notificationError}</div>}
          {notificationLoading ? <div className="notification-empty" role="status">Loading notifications...</div> : items.length ? <div className="notification-list">{items.map((item) => <article className={`notification-item ${item.unread ? 'unread' : ''}`} key={item.id}><div>{(isProvider || isCustomer) && item.relatedType ? <button className="organizer-notification-link" type="button" onClick={() => { if (item.unread) markNotificationRead(item); setActivePanel(''); onNavigate?.(item.relatedType === 'booking' ? 'bookings' : item.relatedType === 'quotation' ? 'quotations' : item.relatedType === 'review' ? 'reviews' : 'events'); }}>{item.title}<ExternalLink size={13}/></button> : <strong>{item.title}</strong>}<p>{item.message}</p></div>{item.unread && canManageServerNotifications && <button className="text-action" type="button" onClick={() => markNotificationRead(item)} disabled={notificationBusy}>Mark read</button>}</article>)}</div> : <div className="notification-empty"><Bell size={20}/><strong>No notifications</strong><span>You’re all caught up.</span></div>}
          <div className="popover-footer">{hasServerNotifications ? <button className="text-action" type="button" onClick={() => { setActivePanel(''); onNavigate?.('notifications'); }}>View all notifications</button> : <button className="text-action subtle-danger" type="button" onClick={() => setItems([])} disabled={!items.length}>Clear notifications</button>}</div>
        </section>}
      </div>}
      <div className="dashboard-popover-anchor dashboard-profile-anchor">
        <button
          ref={photoButtonRef}
          className="dashboard-photo-toggle dashboard-profile-trigger"
          type="button"
          aria-label={`Open account menu for ${name}`}
          aria-haspopup="menu"
          aria-expanded={activePanel === 'profile'}
          aria-controls="dashboard-account-menu"
          title={name}
          onClick={() => setActivePanel((current) => current === 'profile' ? '' : 'profile')}
        >
          <span className="dashboard-avatar">{avatar ? <img src={avatar} alt="" /> : name.trim().charAt(0).toUpperCase()}</span>
          <span className="dashboard-profile-copy"><strong>{name}</strong><small>{roleLabel}</small></span>
          <ChevronDown className={`dashboard-profile-caret ${activePanel === 'profile' ? 'is-open' : ''}`} size={15} aria-hidden="true"/>
        </button>
        {activePanel === 'profile' && <section
          ref={profileMenuRef}
          id="dashboard-account-menu"
          className="dashboard-popover dashboard-profile-popover"
          role="menu"
          aria-label={isAdmin ? 'Administrator account menu' : 'Profile menu'}
        >
          {isCustomer ? <>
            <button className="dashboard-profile-menu-item" type="button" role="menuitem" onClick={() => { setActivePanel(''); onNavigate?.('profile'); }}><UserRound size={16} aria-hidden="true"/><span>{translate('nav.customer.myProfile', language)}</span></button>
            <button className="dashboard-profile-menu-item" type="button" role="menuitem" onClick={() => { setActivePanel(''); onNavigate?.('account-settings'); }}><Settings size={16} aria-hidden="true"/><span>{translate('nav.customer.settings', language)}</span></button>
          </> : isAdmin ? <>
            <div className="dashboard-profile-menu-header" role="group" aria-label="Signed-in administrator">
              <span className="dashboard-profile-menu-avatar">{avatar ? <img src={avatar} alt=""/> : name.trim().charAt(0).toUpperCase()}</span>
              <div><strong>{name}</strong><span>{user.email}</span><small>{accountRoleLabel}</small></div>
            </div>
            <a className="dashboard-profile-menu-item" role="menuitem" href="/admin/account-settings#profile-photo" onClick={(event) => {
              event.preventDefault();
              setActivePanel('');
              onNavigate?.('account-settings#profile-photo');
            }}><Image size={16} aria-hidden="true"/><span>Manage profile photo</span></a>
            <a className="dashboard-profile-menu-item" role="menuitem" href="/admin/account-settings" onClick={(event) => {
              event.preventDefault();
              setActivePanel('');
              onNavigate?.('account-settings');
            }}><Settings size={16} aria-hidden="true"/><span>Account settings</span></a>
          </> : <>
            <button className="dashboard-profile-menu-item" type="button" role="menuitem" onClick={() => { setActivePanel(''); setPhotoError(''); setPhotoSuccess(''); setViewingPhoto(true); }}><Image size={16} aria-hidden="true"/><span>Manage profile photo</span></button>
            <button className="dashboard-profile-menu-item" type="button" role="menuitem" onClick={() => { setActivePanel(''); onNavigate?.(isCustomer ? 'account-settings' : providerWorkspace === 'services' ? 'account' : 'profile'); }}><Settings size={16} aria-hidden="true"/><span>Account settings</span></button>
          </>}
          <div className="dashboard-profile-menu-divider" role="separator"/>
          <button className="dashboard-profile-menu-item dashboard-profile-menu-logout" type="button" role="menuitem" onClick={() => { setActivePanel(''); onLogout(); }}><LogOut size={16} aria-hidden="true"/><span>{isAdmin ? 'Logout' : translate('logout', language)}</span></button>
        </section>}
      </div>
    </div>
    {viewingPhoto && <div className="profile-photo-overlay" onClick={(event) => { if (event.target === event.currentTarget) closeProfilePhoto(); }}>
      <section className="profile-photo-modal" role="dialog" aria-modal="true" aria-labelledby="profile-photo-title">
        <button ref={closePhotoButtonRef} className="icon-button profile-photo-close" type="button" aria-label={translate('close', language)} onClick={closeProfilePhoto}><X size={19}/></button>
        <h2 id="profile-photo-title">{translate('profilePhoto', language)}</h2>
        <div className="profile-photo-preview">{previewUrl || avatar ? <img src={previewUrl || avatar} alt={`${name}'s profile`} /> : <UserRound size={104} aria-label={translate('defaultProfileAvatar', language)}/>}</div>
        <strong className="profile-photo-name">{name}</strong>
        <span className="profile-photo-email">{user.email}</span>
        <span className="profile-photo-role">{roleLabel}</span>
        <input ref={photoInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseProfilePhoto} aria-label={translate('choosePhoto', language)} />
        {photoError && <p className="profile-photo-message error" role="alert">{photoError}</p>}
        {photoSuccess && <p className="profile-photo-message success" role="status">{photoSuccess}</p>}
        {photoLoading && <p className="profile-photo-loading" role="status">{translate('photoLoading', language)}</p>}
        <div className="profile-photo-actions">
          {photoSaving && <p className="profile-photo-loading" role="status">{translate('photoSaving', language)}</p>}
          {selectedPhoto ? <>
            <button type="button" className="button" onClick={uploadProfilePhoto} disabled={photoLoading || photoSaving}>{translate('uploadPhoto', language)}</button>
            <button type="button" className="button secondary" onClick={discardPhotoPreview} disabled={photoLoading || photoSaving}>{translate('cancel', language)}</button>
          </> : <>
            <button type="button" className="button" onClick={() => photoInputRef.current?.click()} disabled={photoLoading || photoSaving}>{avatar ? translate('changePhoto', language) : translate('uploadPhoto', language)}</button>
            {avatar && <button type="button" className="button secondary" onClick={removeProfilePhoto} disabled={photoLoading || photoSaving}>{translate('removePhoto', language)}</button>}
          </>}
        </div>
      </section>
    </div>}
  </header>;
}

const DashboardHeader = Navbar;

function DashboardSettings({ user }) {
  const storageKey = `eventhub-demo-settings:${user.email}`;
  const [initialPreferences] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === null) return { settings: { emailNotifications: true, weeklySummary: false }, error: '' };
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Saved preferences are invalid.');
      return { settings: { emailNotifications: parsed.emailNotifications !== false, weeklySummary: parsed.weeklySummary === true }, error: '' };
    } catch {
      return { settings: { emailNotifications: true, weeklySummary: false }, error: 'Preferences could not be loaded from browser storage.' };
    }
  });
  const [settings, setSettings] = useState(initialPreferences.settings);
  const [storageError, setStorageError] = useState(initialPreferences.error);
  function toggleSetting(key) {
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageError('');
    } catch {
      setStorageError('Changes apply for this visit, but browser storage is unavailable.');
    }
  }
  return <section className="dashboard-settings">
    <div className="page-heading"><div><p className="eyebrow">ACCOUNT</p><h2>Account settings</h2><p className="muted">Manage local preferences for this browser.</p></div></div>
    <div className="panel settings-preferences">
      <label><span><strong>Email notifications</strong><small>Show account and booking updates in this demo.</small></span><input type="checkbox" checked={Boolean(settings.emailNotifications)} onChange={() => toggleSetting('emailNotifications')}/></label>
      <label><span><strong>Weekly summary</strong><small>Enable a weekly activity summary preference.</small></span><input type="checkbox" checked={Boolean(settings.weeklySummary)} onChange={() => toggleSetting('weeklySummary')}/></label>
      {storageError && <p className="field-error" role="status">{storageError}</p>}
    </div>
  </section>;
}

function PasswordField({ name, label, value, onChange, autoComplete = 'current-password', language, placeholder, minLength, maxLength, describedBy, invalid = false }) {
  const [visible, setVisible] = useState(false);
  const inputId = `auth-${name}`;
  return <div className="field"><label htmlFor={inputId}>{label}</label><div className="password-input-wrap"><input id={inputId} aria-describedby={describedBy} aria-invalid={invalid || undefined} name={name} type={visible ? 'text' : 'password'} autoComplete={autoComplete} placeholder={placeholder} minLength={minLength} maxLength={maxLength} value={value} onChange={onChange} required /><button className="password-visibility" type="button" aria-label={translate(visible ? 'hidePassword' : 'showPassword', language)} title={translate(visible ? 'hidePassword' : 'showPassword', language)} onClick={() => setVisible((current) => !current)}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></div>;
}

function EmptyState({ title, message }) {
  return <div className="empty panel"><Logo size="md" variant="full"/><strong>{title}</strong><span>{message}</span></div>;
}

function Reveal({ children, className = '', direction = 'up', delay = 0, as: Component = 'div' }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || !ref.current) {
      setVisible(true);
      return undefined;
    }

    const node = ref.current;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      });
    }, { threshold: 0.2 });

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return React.createElement(Component, {
    ref,
    className: `reveal reveal-${direction} ${visible ? 'is-visible' : ''} ${className}`.trim(),
    style: { transitionDelay: `${delay}ms` },
    children,
  });
}

function BackToTopButton() {
  const [visible, setVisible] = useState(false);
  const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 260);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  return <button type="button" className="back-to-top" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' })}>↑</button>;
}

function SearchResultsPage({ initialQuery, initialCategory = '', initialLocation = '', onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(initialCategory);
  const [location, setLocation] = useState(initialLocation);
  const [results, setResults] = useState({ events: [], vendors: [], services: [], categories: [] });
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(Boolean(initialQuery || initialCategory || initialLocation));
  const [searchError, setSearchError] = useState('');
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    const term = initialQuery.trim();
    if (!term && !initialCategory && !initialLocation) {
      setLoading(false);
      setResults({ events: [], vendors: [], services: [], categories: [] });
      setErrors({});
      return undefined;
    }

    let active = true;
    setLoading(true);
    setErrors({});
    const params = new URLSearchParams();
    if (term) params.set('search', term);
    if (initialCategory) params.set('category', initialCategory);
    if (initialLocation) params.set('location', initialLocation);
    params.set('page', '1');
    params.set('limit', '6');
    const listingQuery = params.toString();
    const categorySearch = new URLSearchParams({ search: term || initialCategory }).toString();
    Promise.allSettled([
      api(`/platform/events?${listingQuery}`),
      api(`/platform/vendors?${listingQuery}`),
      api(`/platform/services?${listingQuery}`),
      api(`/platform/categories?${categorySearch}`),
    ]).then((responses) => {
      if (!active) return;
      const keys = ['events', 'vendors', 'services', 'categories'];
      const nextResults = {};
      const nextErrors = {};
      responses.forEach((result, index) => {
        const key = keys[index];
        if (result.status === 'rejected') {
          nextResults[key] = [];
          nextErrors[key] = result.reason?.message || `Unable to search ${key}.`;
        } else {
          nextResults[key] = Array.isArray(result.value?.data) ? result.value.data : [];
        }
      });
      setResults(nextResults);
      setErrors(nextErrors);
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [initialQuery, initialCategory, initialLocation, retryKey]);

  function submitSearch(event) {
    event.preventDefault();
    const term = query.trim();
    if (!term && !category && !location) {
      setSearchError('Enter a search term or choose a category or location.');
      return;
    }
    setSearchError('');
    const params = new URLSearchParams();
    if (term) params.set('q', term);
    if (category) params.set('category', category);
    if (location) params.set('location', location);
    onNavigate(`/search?${params.toString()}`);
  }

  const sections = [
    { key: 'events', title: 'Events', getTitle: (item) => item.title, getPath: (item) => `/events/${encodeURIComponent(item.id)}` },
    { key: 'vendors', title: 'Providers', getTitle: (item) => item.business_name || item.name, getPath: (item) => `/vendors/${encodeURIComponent(item.id)}` },
    { key: 'services', title: 'Services', getTitle: (item) => item.title, getPath: (item) => `/services/${encodeURIComponent(item.id)}` },
    { key: 'categories', title: 'Categories', getTitle: (item) => item.name, getPath: (item) => `/categories/${encodeURIComponent(item.slug || item.name)}` },
  ];
  const hasResults = Object.values(results).some((items) => items.length > 0);
  const categoryOptions = results.categories;
  const searchLocations = [...new Set([...getHomepageLocationOptions(results.events, results.vendors, results.services), initialLocation].filter(Boolean))];
  const hasSearch = Boolean(initialQuery || initialCategory || initialLocation);
  function getListingPath(key) {
    const params = new URLSearchParams();
    if (initialQuery.trim()) params.set('search', initialQuery.trim());
    if (initialCategory) params.set('category', initialCategory);
    if (initialLocation) params.set('location', initialLocation);
    return `/${key}${params.size ? `?${params.toString()}` : ''}`;
  }

  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">DISCOVERY</p><h1>Search EventHub</h1><p className="muted">Search events, vendors, services, categories, and locations.</p></div></div>
    <form className="panel home-global-search" role="search" onSubmit={submitSearch}>
      <label className="search-box"><Search size={16}/><input autoFocus type="search" maxLength="120" value={query} onChange={(event) => { setQuery(event.target.value); setSearchError(''); }} aria-label="Search events, vendors, services, categories, and locations" placeholder="Try a service, city, or category" /></label>
      <label className="field"><span>Category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{categoryOptions.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select></label>
      <label className="field"><span>Location</span><select value={location} onChange={(event) => setLocation(event.target.value)}><option value="">All locations</option>{searchLocations.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <button className="button" type="submit">Search</button>
    </form>
    {searchError && <p className="field-error" role="alert">{searchError}</p>}
    {loading ? <div className="loading" role="status"><span className="spinner"/>Searching public listings…</div>
      : hasSearch ? <div className="content-stack"><div className="search-result-sections">
        {sections.map((section) => <section key={section.key} className="content-stack">
          <div className="section-header compact-header"><div><p className="eyebrow">{section.title.toUpperCase()}</p><h2>{section.title}</h2></div>{section.key !== 'categories' && <button className="button secondary small" type="button" onClick={() => onNavigate(getListingPath(section.key))}>{t('viewAll')}</button>}</div>
          {errors[section.key] ? <div className="alert error" role="alert">{errors[section.key]}<button className="button secondary small" type="button" onClick={() => setRetryKey((value) => value + 1)}>Retry search</button></div>
            : results[section.key].length ? <div className="search-result-list">{results[section.key].map((item) => <button className="info-card" key={item.id} type="button" onClick={() => onNavigate(section.getPath(item))}>
              <strong>{section.getTitle(item) || 'Untitled listing'}</strong>
              <span>{item.city || item.location || item.type || item.category || item.description || ''}</span>
            </button>)}</div>
              : <p className="muted">No matching {section.title.toLowerCase()}.</p>}
        </section>)}
        {!hasResults && !Object.keys(errors).length && <div className="empty panel"><strong>No results found</strong><span>Try a different search term or browse the public listings.</span></div>}
      </div>
      <MapSection events={results.events} />
    </div> : <div className="empty panel"><strong>Search public listings</strong><span>Enter an event, vendor, service, category, or location above.</span></div>}
  </div></main>;
}

function VendorApplicationPage({ user, onNavigate }) {
  const language = useLanguage();
  if (!user) {
    return <main className="page-shell"><div className="content-stack"><div className="empty panel"><strong>Sign in to apply as a Provider</strong><span>Provider business applications are linked to your EventHub account and reviewed before approval.</span><button className="button" type="button" onClick={() => { sessionStorage.setItem('eventhub_after_login', '/vendor-application'); onNavigate('/login'); }}>Sign in</button><button className="button secondary" type="button" onClick={() => onNavigate('/register')}>{translate('publicCreateVendorAccount', language)}</button></div></div></main>;
  }
  return <ProviderApplicationPage user={user} onNavigate={onNavigate} />;
}

function ProviderApplicationPage({ user, onNavigate }) {
  const language = useLanguage();
  const [application, setApplication] = useState(null);
  const [categories, setCategories] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [selectedDocuments, setSelectedDocuments] = useState([]);
  const [form, setForm] = useState({ businessName: '', categoryId: '', city: '', description: '' });
  const [loading, setLoading] = useState(Boolean(user));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [categoryRetry, setCategoryRetry] = useState(0);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!user || !['customer', 'provider'].includes(user.role)) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    Promise.allSettled([api('/platform/vendor-application'), api('/platform/categories'), api('/platform/vendor-application/documents')]).then(([applicationResult, categoryResult, documentResult]) => {
      if (!active) return;
      if (applicationResult.status === 'rejected') {
        setError(applicationResult.reason?.message || 'Unable to load provider application details.');
        return;
      }
      const applicationResponse = applicationResult.value;
      const categoryResponse = categoryResult.status === 'fulfilled' ? categoryResult.value : null;
      const current = applicationResponse?.data && !Array.isArray(applicationResponse.data) ? applicationResponse.data : null;
      setApplication(current);
      setCategories(Array.isArray(categoryResponse?.data) ? categoryResponse.data : []);
      if (documentResult.status === 'fulfilled') setDocuments(Array.isArray(documentResult.value?.data) ? documentResult.value.data : []);
      if (categoryResult.status === 'rejected') setCategoryError(categoryResult.reason?.message || 'Service categories are unavailable.');
      if (current) {
        setForm({
          businessName: current.business_name || '',
          categoryId: current.category_id ? String(current.category_id) : '',
          city: current.city || '',
          description: current.description || '',
        });
      }
      setError('');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [user]);

  async function submitApplication(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await api('/platform/vendor-application', {
        method: 'POST',
        body: JSON.stringify({
          businessName: form.businessName.trim(),
          categoryId: form.categoryId || null,
          city: form.city.trim(),
          description: form.description.trim(),
        }),
      });
      if (response?.data?.verificationStatus === 'pending') {
        setApplication({ ...response.data, business_name: form.businessName.trim() });
      }
      for (const file of selectedDocuments) {
        await api(`/platform/vendor-application/documents?filename=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type },
        });
      }
      if (selectedDocuments.length) {
        const documentResponse = await api('/platform/vendor-application/documents');
        setDocuments(documentResponse.data || []);
        setSelectedDocuments([]);
      }
      setNotice(response?.message || 'Your application was submitted for review.');
    } catch (issue) {
      setError(issue.message || 'Unable to submit your provider application.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadApplicationDocuments(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      for (const file of selectedDocuments) {
        await api(`/platform/vendor-application/documents?filename=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type },
        });
      }
      const response = await api('/platform/vendor-application/documents');
      setDocuments(response.data || []);
      setSelectedDocuments([]);
      setNotice('Verification documents uploaded securely.');
    } catch (issue) {
      setError(issue.message || 'Unable to upload verification documents.');
    } finally {
      setBusy(false);
    }
  }

  function chooseVerificationDocuments(event) {
    const files = Array.from(event.target.files || []);
    const invalid = files.find((file) => !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024);
    if (invalid) {
      setError('Upload PDF, JPEG, or PNG files that are no larger than 5 MB each.');
      setSelectedDocuments([]);
      event.target.value = '';
      return;
    }
    setError('');
    setSelectedDocuments(files);
  }

  if (!user) return <main className="page-shell"><div className="content-stack"><div className="empty panel"><strong>Sign in to apply as a Provider</strong><span>Provider business applications are linked to your EventHub account and reviewed before approval.</span><button className="button" type="button" onClick={() => { sessionStorage.setItem('eventhub_after_login', '/vendor-application'); onNavigate('/login'); }}>Sign in</button><button className="button secondary" type="button" onClick={() => onNavigate('/register')}>{translate('publicCreateProviderAccount', language)}</button></div></div></main>;
  if (user.role === 'admin') return <main className="page-shell"><div className="empty panel"><strong>Admin account</strong><span>Provider approval and role management remain with the admin dashboard.</span><button className="button" type="button" onClick={() => onNavigate('/admin')}>Open admin dashboard</button></div></main>;
  if (!['customer', 'provider'].includes(mainRoleForRole(user.role))) return <main className="page-shell"><div className="alert error">This account is not eligible to submit a provider business application.</div></main>;

  return <main className="page-shell"><div className="content-stack vendor-application-page">
    <div className="section-header"><div><p className="eyebrow">PROVIDER BUSINESS ONBOARDING</p><h1>Apply to offer services as a Provider</h1><p className="muted">Applications are reviewed by the EventHub team. Submitting this form does not grant access to restricted business features.</p></div></div>
    {error && <div className="alert error" role="alert">{error}</div>}
    {categoryError && <div className="alert warning" role="status">{categoryError} You may submit without selecting a category.</div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {loading ? <div className="loading" role="status"><span className="spinner"/>Loading application status…</div>
      : ['pending', 'under_review'].includes(application?.verification_status) ? <section className="panel vendor-application-status"><span className="pill pending">{application.verification_status === 'pending' ? 'Pending review' : 'Under review'}</span><h2>{application.business_name}</h2><p>Your application is with our review team. You may submit supporting documents while it is being reviewed.</p>{application.category_name && <p>Category: {application.category_name}</p>}<form onSubmit={uploadApplicationDocuments}><label className="field"><span>Verification documents (PDF, JPEG, PNG; up to 5 MB each)</span><input type="file" accept="application/pdf,image/jpeg,image/png" multiple onChange={chooseVerificationDocuments}/></label>{selectedDocuments.length > 0 && <p>{selectedDocuments.length} document(s) selected.</p>}<button type="submit" className="button secondary" disabled={busy || !selectedDocuments.length}>{busy ? 'Uploading…' : 'Upload documents'}</button></form>{documents.length > 0 && <div className="list-stack">{documents.map((document) => <div key={document.id} className="list-card"><strong>{document.original_name}</strong><small>{document.content_type} · {Math.ceil(document.file_size / 1024)} KB</small></div>)}</div>}</section>
        : application?.verification_status === 'verified' ? <section className="panel vendor-application-status"><span className="pill verified">Approved</span><h2>{application.business_name}</h2><p>Your provider business profile has been approved. Your Provider role and permissions remain managed by the platform's existing access rules.</p><button className="button" type="button" onClick={() => onNavigate('/provider/dashboard')}>Open Provider Dashboard</button></section>
          : <form className="panel vendor-application-form" onSubmit={submitApplication}>
            {application?.verification_status === 'rejected' && <p className="alert error">Previous application was not approved: {application.verification_reason || 'No reason was provided.'} You may update the details and resubmit.</p>}
            {application?.verification_status === 'information_requested' && <p className="alert warning">Additional information was requested: {application.verification_reason || 'Review the requested information and update your application.'}</p>}
            <label className="field"><span>Business name</span><input name="businessName" minLength="2" maxLength="160" required value={form.businessName} onChange={(event) => setForm((current) => ({ ...current, businessName: event.target.value }))}/></label>
            <label className="field"><span>Service category</span><select name="categoryId" value={form.categoryId} onChange={(event) => setForm((current) => ({ ...current, categoryId: event.target.value }))}><option value="">Select a category (optional)</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <label className="field"><span>City or service area</span><input name="city" maxLength="120" value={form.city} onChange={(event) => setForm((current) => ({ ...current, city: event.target.value }))}/></label>
            <label className="field"><span>Business description</span><textarea name="description" rows="4" maxLength="1500" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>
            <label className="field"><span>Verification documents (PDF, JPEG, PNG; up to 5 MB each)</span><input type="file" accept="application/pdf,image/jpeg,image/png" multiple onChange={chooseVerificationDocuments}/></label>
            {selectedDocuments.length > 0 && <p>{selectedDocuments.length} document(s) selected.</p>}
            <button type="submit" className="button" disabled={busy || loading}>{busy ? 'Submitting…' : application?.verification_status === 'rejected' ? 'Resubmit application' : 'Submit application'}</button>
          </form>}
  </div></main>;
}

function PublicOverview({ user, currentPath, onNavigate, onLogout }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [siteContactInfo, setSiteContactInfo] = useState(buildContactInfo);

  useEffect(() => {
    const params = new URLSearchParams(String(currentPath).split('?')[1] || '');
    if (params.get('section') !== 'updates') return undefined;
    const frame = requestAnimationFrame(() => {
      document.getElementById('homepage-featured-updates')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentPath]);

  return <>
    <div className="public-site-layout">
      <AppHeader user={user} currentPath={currentPath || '/'} onNavigate={onNavigate} onLogout={onLogout} onOpenLogin={() => onNavigate('/login')} onOpenRegister={() => onNavigate('/register')} onContactInfoChange={setSiteContactInfo} />
      <main className="platform-landing" id="main-content" tabIndex="-1">
      <section className="homepage-hero">
        <HomeHeroSlider onNavigate={onNavigate}/>
        <div className="homepage-hero-content">
          <h1 aria-label={`${t('publicHomeHeroTitle')} ${t('publicHomeHeroAccent')}`}>
            <span className="homepage-hero-title-line">{t('publicHomeHeroTitle')}</span>
            <span className="homepage-hero-accent">{t('publicHomeHeroAccent')}</span>
          </h1>
          <p>{t('publicHomeHeroDescription')}</p>
        </div>
      </section>
      <div className="homepage-search-panel">
        <HomepageSearch api={api} onNavigate={onNavigate} />
      </div>
      <PostsFeed api={api} onNavigate={onNavigate} showHeading={false} showFilters homepageSections/>
      </main>
      <AppFooter contactInfo={siteContactInfo}/>
    </div>
    <BackToTopButton/>
    <AIChatWidget user={user} onNavigate={onNavigate}/>
  </>;
}

function PublicPageLayout({ currentPath, user, onNavigate, onLogout, children }) {
  const [siteContactInfo, setSiteContactInfo] = useState(buildContactInfo);
  return <>
    <div className="public-site-layout">
      <AppHeader user={user} currentPath={currentPath} onNavigate={onNavigate} onLogout={onLogout} onOpenLogin={() => onNavigate('/login')} onOpenRegister={() => onNavigate('/register')} onContactInfoChange={setSiteContactInfo} />
      <div id="main-content" className="public-main-content" tabIndex="-1"><div className="ui-page-shell">{children}</div></div>
      <AppFooter contactInfo={siteContactInfo} />
    </div>
    <AIChatWidget user={user} onNavigate={onNavigate}/>
  </>;
}

function getBrowseEventStatus(event) {
  const now = Date.now();
  const start = event?.startDate ? new Date(event.startDate).getTime() : NaN;
  const end = event?.endDate ? new Date(event.endDate).getTime() : NaN;
  if (String(event?.status || '').toLowerCase() === 'completed') return 'Past';
  if (Number.isFinite(start) && start > now) return 'Upcoming';
  if (Number.isFinite(start) && Number.isFinite(end) && start <= now && end >= now) return 'Ongoing';
  if (Number.isFinite(start) && start < now && (!Number.isFinite(end) || end < now)) return 'Past';
  return event?.status || 'Upcoming';
}

function EventsPage({ onNavigate, user, currentPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const initialQuery = getListingFiltersFromPath(currentPath);
  const routePath = String(currentPath).split('?')[0];
  const routeFilter = new URLSearchParams(String(currentPath).split('?')[1] || '').get('filter');
  const isUpcomingView = routePath === '/events/upcoming' || routeFilter === 'upcoming';
  const isFreeView = routeFilter === 'free';
  const isFeaturedView = routeFilter === 'featured';
  const [events, setEvents] = useState([]);
  const [categories, setCategories] = useState([]);
  const [featured, setFeatured] = useState(null);
  const [featuredEventCount, setFeaturedEventCount] = useState(0);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const [featuredError, setFeaturedError] = useState('');
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [search, setSearch] = useState(initialQuery.search);
  const [location, setLocation] = useState(initialQuery.location);
  const [category, setCategory] = useState(initialQuery.category);
  const [startDate, setStartDate] = useState(initialQuery.startDate);
  const [endDate, setEndDate] = useState(initialQuery.endDate);
  const [datePreset, setDatePreset] = useState(initialQuery.datePreset);
  const [priceFilter, setPriceFilter] = useState(initialQuery.priceFilter);
  const [minPrice, setMinPrice] = useState(initialQuery.minPrice);
  const [maxPrice, setMaxPrice] = useState(initialQuery.maxPrice);
  const [eventStatus, setEventStatus] = useState(initialQuery.status);
  const [sort, setSort] = useState(initialQuery.sort);
  const [page, setPage] = useState(initialQuery.page);
  const [pageSize, setPageSize] = useState(initialQuery.limit);
  const [pagination, setPagination] = useState({ total: 0, page: 1, totalPages: 1, limit: 6 });
  const [upcomingTotal, setUpcomingTotal] = useState(null);
  const [upcomingTotalError, setUpcomingTotalError] = useState('');
  const [eventCategoryTotal, setEventCategoryTotal] = useState(0);
  const [eventCategoryError, setEventCategoryError] = useState('');
  const [requestEvent, setRequestEvent] = useState(null);
  const [requestForm, setRequestForm] = useState({ event_title: '', event_type: '', requested_date: '', requested_location: '', requester_name: '', requester_email: '', service_category: '', guest_count: '', budget: '', notes: '' });
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestSuccess, setRequestSuccess] = useState('');
  const [eventShareMessage, setEventShareMessage] = useState('');
  const lastRoutePath = useRef(currentPath);
  const listingPageSize = isUpcomingView ? 6 : pageSize;
  const eventListingQuery = useMemo(() => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(listingPageSize),
      sort: isUpcomingView || isFreeView ? 'upcoming' : sort,
    });
    if (isUpcomingView) {
      params.set('filter', 'upcoming');
    } else if (isFreeView || isFeaturedView) {
      params.set('filter', isFreeView ? 'free' : 'featured');
    }
    if (eventStatus) params.set('status', eventStatus);
    if (search.trim()) params.set('search', search.trim());
    if (category) params.set('category', category);
    if (location) params.set('location', location);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    if (datePreset) params.set('datePreset', datePreset);
    if (priceFilter) params.set('priceFilter', priceFilter);
    if (!isFreeView && minPrice !== '') params.set('minPrice', minPrice);
    if (!isFreeView && maxPrice !== '') params.set('maxPrice', maxPrice);
    return params.toString();
  }, [
    isUpcomingView, isFreeView, isFeaturedView, page, listingPageSize, sort, eventStatus,
    datePreset, search, category, location, startDate, endDate, minPrice,
    maxPrice, priceFilter,
  ]);
  const eventListingUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (isFreeView || isFeaturedView) params.set('filter', isFreeView ? 'free' : 'featured');
    for (const [key, value] of Object.entries({
      search: search.trim(), location, category, startDate, endDate, datePreset, priceFilter,
      minPrice: isFreeView ? '' : minPrice, maxPrice: isFreeView ? '' : maxPrice,
      filter: isFreeView || isFeaturedView ? '' : ['upcoming', 'free'].includes(eventStatus) ? eventStatus : '',
      status: isFreeView || isFeaturedView ? '' : ['upcoming', 'free'].includes(eventStatus) ? '' : eventStatus,
    })) {
      if (value) params.set(key, value);
    }
    if (sort !== 'upcoming') params.set('sort', sort);
    if (page > 1) params.set('page', String(page));
    if (pageSize !== 6) params.set('limit', String(pageSize));
    const query = params.toString();
    return `${routePath}${query ? `?${query}` : ''}`;
  }, [
    routePath, isFreeView, isFeaturedView, search, location, category, startDate, endDate, datePreset,
    priceFilter, minPrice, maxPrice, eventStatus, sort, page, pageSize,
  ]);

  useEffect(() => {
    if (lastRoutePath.current === currentPath) return;
    lastRoutePath.current = currentPath;
    const filters = getListingFiltersFromPath(currentPath);
    setSearch(filters.search);
    setLocation(filters.location);
    setCategory(filters.category);
    setStartDate(filters.startDate);
    setEndDate(filters.endDate);
    setDatePreset(filters.datePreset);
    setPriceFilter(filters.priceFilter);
    setMinPrice(filters.minPrice);
    setMaxPrice(filters.maxPrice);
    setEventStatus(filters.status);
    setSort(filters.sort);
    setPage(filters.page);
    setPageSize(filters.limit);
  }, [currentPath]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError('');
      try {
        const response = await api(`/platform/events?${eventListingQuery}`);
        if (!active) return;
        setEvents(Array.isArray(response?.data) ? response.data : []);
        const nextPagination = response?.pagination || { total: 0, page: 1, totalPages: 1, limit: 6 };
        setPagination(nextPagination);
        if (nextPagination.page !== page) setPage(nextPagination.page);
      } catch (issue) {
        if (!active) return;
        setEvents([]);
        setPagination({ total: 0, page: 1, totalPages: 1, limit: 6 });
        setError(issue.status ? `${t('loadEventsError')} (${issue.status})` : t('loadEventsError'));
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [eventListingQuery, reloadKey]);

  useEffect(() => {
    if (isUpcomingView) return undefined;
    window.history.replaceState({}, '', eventListingUrl);
  }, [eventListingUrl, isUpcomingView]);

  useEffect(() => {
    if (!isUpcomingView && !isFreeView) return undefined;
    let active = true;
    setUpcomingTotalError('');
    api(`/platform/events?filter=${isFreeView ? 'free' : 'upcoming'}&limit=1`).then((response) => {
      if (active) setUpcomingTotal(Number(response?.pagination?.total || 0));
    }).catch((issue) => {
      if (active) {
        setUpcomingTotal(null);
        setUpcomingTotalError(issue.status ? `${t('loadEventsError')} (${issue.status})` : t('loadEventsError'));
      }
    });
    return () => { active = false; };
  }, [isUpcomingView, isFreeView, reloadKey]);

  useEffect(() => {
    let active = true;
    if (!isUpcomingView) {
      setEventCategoryError('');
      api('/platform/events/categories').then((response) => {
        if (active) {
          const availableCategories = Array.isArray(response?.data) ? response.data : [];
          setCategories(availableCategories);
          setEventCategoryTotal(availableCategories.reduce((total, item) => total + Number(item.total || 0), 0));
        }
      }).catch((issue) => {
        if (active) {
          setCategories([]);
          setEventCategoryTotal(0);
          setEventCategoryError(issue.status ? `${t('loadEventsError')} (${issue.status})` : t('loadEventsError'));
        }
      });
    }
    api('/platform/events/featured').then((response) => {
      if (active) {
        const featuredEvents = Array.isArray(response?.data) ? response.data : [];
        setFeatured(featuredEvents[0] || null);
        setFeaturedEventCount(featuredEvents.length);
        setFeaturedError('');
      }
    }).catch(() => {
      if (active) {
        setFeatured(null);
        setFeaturedEventCount(0);
        setFeaturedError(t('featuredError'));
      }
    }).finally(() => {
      if (active) setFeaturedLoading(false);
    });
    return () => { active = false; };
  }, [isUpcomingView, reloadKey]);

  async function viewDetails(eventId) {
    onNavigate(`/events/${encodeURIComponent(eventId)}`);
  }

  async function shareEvent(event) {
    const url = `${window.location.origin}/events/${encodeURIComponent(event.id)}`;
    try {
      if (navigator.share) await navigator.share({ title: event.title, url });
      else {
        await navigator.clipboard.writeText(url);
        setEventShareMessage(t('eventLinkCopied'));
      }
    } catch (issue) {
      if (issue.name !== 'AbortError') setEventShareMessage(t('eventShareFailed'));
    }
  }

  function openPackageRequest(event) {
    setRequestEvent(event);
    setRequestForm({ event_title: event.title || '', event_type: event.type || '', requested_date: '', requested_location: event.location || '', requester_name: '', requester_email: '', service_category: '', guest_count: '', budget: '', notes: '' });
    setRequestError('');
    setRequestSuccess('');
  }

  async function submitPackageRequest(event) {
    event.preventDefault();
    if (!requestEvent || requestBusy || requestSuccess) return;
    setRequestBusy(true);
    setRequestError('');
    try {
      await api('/platform/event-package-requests', {
        method: 'POST',
        body: JSON.stringify({
          event_id: requestEvent.id,
          event_title: requestForm.event_title.trim() || requestEvent.title,
          event_type: requestForm.event_type.trim() || null,
          requested_date: requestForm.requested_date ? new Date(requestForm.requested_date).toISOString().slice(0, 16) : null,
          requested_location: requestForm.requested_location.trim() || null,
          requester_name: requestForm.requester_name,
          requester_email: requestForm.requester_email,
          service_category: requestForm.service_category.trim() || null,
          guest_count: requestForm.guest_count ? Number(requestForm.guest_count) : null,
          budget: requestForm.budget ? Number(requestForm.budget) : null,
          notes: requestForm.notes.trim() || null,
        }),
      });
      setRequestSuccess(t('requestSuccess'));
    } catch (issue) {
      setRequestError(issue.status === 400 ? t('requestValidationError') : issue.status === 404 ? t('eventUnavailable') : issue.status ? `${t('requestFailure')} (${issue.status})` : t('requestFailure'));
    } finally {
      setRequestBusy(false);
    }
  }

  function updateRequestField(event) {
    const { name, value } = event.target;
    setRequestForm((current) => ({ ...current, [name]: value }));
  }

  function planEvent() {
    openPackageRequest({ id: null, title: '', type: '', location: null, startDate: null });
  }

  const categoryOptions = [...new Set(categories.map((value) => String(value?.name || '').trim()).filter(Boolean))];
  const selectedCategory = categories.find((value) => String(value?.id) === category
    || String(value?.slug || '').toLowerCase() === category.toLowerCase()
    || String(value?.name || '').toLowerCase() === category.toLowerCase());
  const translateEventCategory = (value) => {
    const key = getEventCategoryTranslationKey(value);
    return key ? t(key) : value;
  };
  const totalPages = Math.max(1, pagination.totalPages || 1);
  const pageWindowStart = Math.max(1, Math.min(page - 2, totalPages - 4));
  const pageNumbers = Array.from({ length: Math.min(5, totalPages) }, (_, index) => pageWindowStart + index);
  const resetFilters = () => {
    setSearch('');
    setLocation('');
    setCategory('');
    setStartDate('');
    setEndDate('');
    setDatePreset('');
    setPriceFilter('');
    setMinPrice('');
    setMaxPrice('');
    setEventStatus(isFreeView ? 'free' : isUpcomingView ? 'upcoming' : '');
    setSort('upcoming');
    setPage(1);
    setPageSize(6);
  };

  const categoryTitle = selectedCategory?.name ? translateEventCategory(selectedCategory.name) : translateEventCategory(category);
  const routeSort = new URLSearchParams(String(currentPath).split('?')[1] || '').get('sort') || '';
  const pageTitle = category ? categoryTitle
    : isFreeView ? t('freePageTitle')
      : isUpcomingView ? t('upcomingPageTitle')
        : isFeaturedView ? t('nav.events.featured')
          : routeSort === 'popular' ? t('nav.events.popular')
            : ['newest', 'recent'].includes(routeSort) ? t('nav.events.recent')
              : t('browseEventsTitle');
  const pageDescription = category
    ? selectedCategory?.description || `${t('pageDescription')} ${categoryTitle}.`
    : isFreeView ? t('freePageDescription')
      : isUpcomingView ? t('upcomingPageDescription')
        : isFeaturedView ? t('featuredPageDescription')
          : routeSort === 'popular' ? t('popularPageDescription')
            : ['newest', 'recent'].includes(routeSort) ? t('recentPageDescription')
              : t('pageDescription');
  return <main className={`page-shell${isUpcomingView ? ' upcoming-events-page' : ''}${isFreeView ? ' free-events-page' : ''}`}><div className="content-stack"><section className="events-discovery-hero"><div className="section-header"><div><p className="eyebrow">EVENTHUB · EVENTS</p><h1>{pageTitle}</h1><p className="muted">{pageDescription}</p></div><div className="events-hero-actions">{mainRoleForRole(user?.role) === 'provider' && user?.providerCapabilities?.events !== false && <button className="button" type="button" onClick={() => onNavigate('/provider/dashboard?workspace=events&view=events')}>{t('createEvent')}</button>}{!isUpcomingView && !isFreeView && <button className="button secondary" type="button" onClick={planEvent}>{t('planMyEvent')}</button>}</div></div><div className="events-discovery-stats">{category ? <div><strong>{selectedCategory?.total?.toLocaleString() || (loading ? '—' : '0')}</strong><span>published {categoryTitle} events</span></div> : isUpcomingView || isFreeView ? <div><strong>{upcomingTotal === null ? '—' : upcomingTotal.toLocaleString()}</strong><span>{isFreeView ? t('totalFreeEvents') : t('totalUpcomingEvents')}</span></div> : <><div><strong>{eventCategoryTotal.toLocaleString()}</strong><span>{t('eventsListedCount')}</span></div><div><strong>{categoryOptions.length.toLocaleString()}</strong><span>{t('eventCategoriesCount')}</span></div><div><strong>{featuredEventCount.toLocaleString()}</strong><span>{t('featuredEventsCount')}</span></div></>}</div>{!isUpcomingView && eventCategoryError && <p className="event-count-error" role="alert">{eventCategoryError}<button type="button" className="button secondary small" onClick={() => setReloadKey((current) => current + 1)}>{t('retry')}</button></p>}{(isUpcomingView || isFreeView) && upcomingTotalError && <p className="event-count-error" role="alert">{upcomingTotalError}<button type="button" className="button secondary small" onClick={() => setReloadKey((current) => current + 1)}>{t('retry')}</button></p>}</section>

    <form className="panel event-filter-panel event-listing-filters" role="search" onSubmit={(submitEvent) => submitEvent.preventDefault()}>
      <div className="event-filters-heading">
        <div><SlidersHorizontal size={17} aria-hidden="true"/><h2>{t('filterEvents')}</h2></div>
        <button type="button" className="button secondary small" onClick={resetFilters}>{t('reset')}</button>
      </div>
      <div className="event-filters-grid">
        <label className="field event-filter-search">
          <span>{t('searchEvents')}</span>
          <span className="event-filter-input-wrap"><Search size={16} aria-hidden="true"/><input className="filter-select" type="search" maxLength={120} value={search} onChange={(changeEvent) => { setPage(1); setSearch(changeEvent.target.value); }} placeholder={t('searchEvents')}/></span>
        </label>
        <label className="field">
          <span>{t('eventCategoryLabel')}</span>
          <select className="filter-select" value={selectedCategory ? String(selectedCategory.id) : category} onChange={(changeEvent) => { setPage(1); setCategory(changeEvent.target.value); }}>
            <option value="">{t('allEventCategories')}</option>
            {categories.map((item) => <option key={item.id} value={String(item.id)}>{translateEventCategory(item.name)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('eventLocationLabel')}</span>
          <input className="filter-select" type="search" maxLength={120} value={location} onChange={(changeEvent) => { setPage(1); setLocation(changeEvent.target.value); }} placeholder={t('allLocations')}/>
        </label>
        <label className="field">
          <span>{t('eventAvailability')}</span>
          <select className="filter-select" value={eventStatus || 'all'} disabled={isUpcomingView || isFreeView} onChange={(changeEvent) => { setPage(1); setEventStatus(changeEvent.target.value === 'all' ? '' : changeEvent.target.value); }}>
            <option value="all">{t('allEvents')}</option>
            <option value="upcoming">{t('upcomingEventsFilter')}</option>
            <option value="ongoing">{t('ongoingEventsFilter')}</option>
            <option value="past">{t('pastEventsFilter')}</option>
            <option value="available">{t('availableEventsFilter')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('upcomingDateFilter')}</span>
          <select className="filter-select" value={datePreset} onChange={(changeEvent) => { setPage(1); setDatePreset(changeEvent.target.value); setStartDate(''); setEndDate(''); }}>
            <option value="">{t('anyEventDate')}</option>
            <option value="upcoming">{t('upcomingEventsFilter')}</option>
            <option value="today">{t('today')}</option>
            <option value="tomorrow">{t('tomorrow')}</option>
            <option value="this_week">{t('thisWeek')}</option>
            <option value="this_weekend">{t('thisWeekend')}</option>
            <option value="this_month">{t('thisMonth')}</option>
            <option value="next_month">{t('nextMonth')}</option>
          </select>
        </label>
        <label className="field event-custom-date">
          <span>{t('fromDate')}</span>
          <input className="filter-select" type="date" value={startDate} max={endDate || undefined} onChange={(changeEvent) => { setPage(1); setStartDate(changeEvent.target.value); setDatePreset(''); }}/>
        </label>
        <label className="field event-custom-date">
          <span>{t('toDate')}</span>
          <input className="filter-select" type="date" value={endDate} min={startDate || undefined} onChange={(changeEvent) => { setPage(1); setEndDate(changeEvent.target.value); setDatePreset(''); }}/>
        </label>
        <label className="field">
          <span>{t('anyTicketPrice')}</span>
          <select className="filter-select" value={priceFilter} disabled={isFreeView} onChange={(changeEvent) => { setPage(1); setPriceFilter(changeEvent.target.value); }}>
            <option value="">{t('anyTicketPrice')}</option>
            <option value="free">{t('eventsFree')}</option>
            <option value="paid">{t('eventsPaid')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('minimumPrice')}</span>
          <input className="filter-select" type="number" min="0" step="0.01" value={minPrice} disabled={isFreeView} onChange={(changeEvent) => { setPage(1); setMinPrice(changeEvent.target.value); }}/>
        </label>
        <label className="field">
          <span>{t('maximumPrice')}</span>
          <input className="filter-select" type="number" min="0" step="0.01" value={maxPrice} disabled={isFreeView} onChange={(changeEvent) => { setPage(1); setMaxPrice(changeEvent.target.value); }}/>
        </label>
        <label className="field">
          <span>{t('sortEvents')}</span>
          <select className="filter-select" value={sort} onChange={(changeEvent) => { setPage(1); setSort(changeEvent.target.value); }}>
            <option value="upcoming">{t('sortSoonest')}</option>
            <option value="date_earliest">{t('sortDateEarliest')}</option>
            <option value="date_latest">{t('sortDateLatest')}</option>
            <option value="newest">{t('sortNewest')}</option>
            <option value="oldest">{t('sortOldest')}</option>
            <option value="title_asc">{t('sortTitleAsc')}</option>
            <option value="title_desc">{t('sortTitleDesc')}</option>
            <option value="price_asc">{t('sortPriceAsc')}</option>
            <option value="price_desc">{t('sortPriceDesc')}</option>
            <option value="popular">{t('mostBooked')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('resultsPerPage')}</span>
          <select className="filter-select" value={pageSize} disabled={isUpcomingView} onChange={(changeEvent) => { setPage(1); setPageSize(Number(changeEvent.target.value)); }}>
            {[6, 12, 24, 50].map((size) => <option key={size} value={size}>{size} {t('perPage')}</option>)}
          </select>
        </label>
      </div>
    </form>

    {!loading && !error && <p className="event-results-count" role="status">{isFreeView ? `${Number(pagination?.total || 0).toLocaleString(language === 'am' ? 'am-ET' : 'en-US')} ${t('freeEventsResult')}` : isUpcomingView ? `${Number(pagination?.total || 0).toLocaleString(language === 'am' ? 'am-ET' : 'en-US')} ${t('upcomingEventsResult')}` : t('eventsFoundCount').replace('{count}', Number(pagination?.total || 0).toLocaleString(language === 'am' ? 'am-ET' : 'en-US'))}</p>}
    {loading ? <div className="card-grid event-list-grid event-skeleton-grid" role="status" aria-label={t('loadingEvents')}>{Array.from({ length: 6 }, (_, index) => <div className="event-skeleton-card" key={index} aria-hidden="true"><span /><div><i /><i /><i /></div></div>)}</div> : error ? <div className="alert error" role="alert"><span>{error}</span><button type="button" className="button secondary small" onClick={() => setReloadKey((current) => current + 1)}>{t('retry')}</button></div> : <>
      {events.length ? <>
        <div className="card-grid event-list-grid">
          {events.map((event) => {
            const timingStatus = getBrowseEventStatus(event);
            const timingStatusLabel = timingStatus === 'Upcoming' ? t('upcomingEventsFilter') : timingStatus === 'Ongoing' ? t('ongoingEventsFilter') : timingStatus === 'Past' ? t('pastEventsFilter') : translateText(timingStatus, language);
            const availableQuantity = Number(event.availableQuantity || 0);
            const freeAvailableQuantity = Number(event.freeAvailableQuantity ?? availableQuantity);
            const displayedAvailability = isFreeView ? freeAvailableQuantity : availableQuantity;
            const price = event.startingPrice === null || event.startingPrice === undefined ? null : Number(event.startingPrice);
            return <article key={event.id} className="info-card event-tile">
              <div className="event-thumb">{event.coverImage && <img src={event.coverImage} alt={event.title} width="960" height="540" loading="lazy" onError={(imageEvent) => { imageEvent.currentTarget.style.display = 'none'; }} />}<span>{event.type ? translateEventCategory(event.type) : t('eventType')}</span></div>
              <div className="event-tile-body">
                <span className="event-tag">{event.type ? translateEventCategory(event.type) : t('eventType')}</span><h3>{event.title}</h3>
                <p className="event-card-description">{event.description || t('eventDescriptionUnavailable')}</p>
                <div className="event-card-details">
                  <p><CalendarDays size={15} aria-hidden="true" /><span>{formatEventDateOnly(event.startDate, language) || t('dateTbd')}</span></p>
                  <p><Clock3 size={15} aria-hidden="true" /><span>{t('eventsStartsAt')} {formatEventTime(event.startDate, language) || t('timeTbd')}{event.endDate ? ` · ${t('eventsEndsAt')} ${formatEventTime(event.endDate, language) || t('timeTbd')}` : ''} EAT</span></p>
                  <p><MapPin size={15} aria-hidden="true" /><span>{[event.venue, event.location].filter(Boolean).join(', ') || t('locationTbd')}</span></p>
                  {event.organizerName && <p><Users size={15} aria-hidden="true" /><span>{t('eventsOrganizedBy')}: {event.organizerName}</span></p>}
                </div>
                {(isUpcomingView || isFreeView) && <EventCountdown startDate={event.startDate} />}
                <div className="event-card-status"><span className={`event-listing-status status-${timingStatus.toLowerCase()}`}>{timingStatusLabel}</span><span className="event-ticket-availability">{displayedAvailability > 0 ? `${displayedAvailability.toLocaleString(language === 'am' ? 'am-ET' : 'en-US')} ${t('ticketsAvailable')}` : t('ticketsUnavailable')}</span></div>
                <div className="event-card-price"><strong>{isFreeView ? `${t('eventsFree')} · ETB 0` : price === null ? t('ticketsUnavailable') : price === 0 ? `${t('eventsFree')} · ETB 0` : formatEventBudget(price, language)}</strong><span className={isFreeView || price === 0 ? 'event-price-label free' : 'event-price-label'}>{isFreeView || price === 0 ? t('eventsFree') : price === null ? '' : t('eventsPaid')}</span></div>
                <div className="pricing-row compact-row event-card-actions"><button type="button" className="button secondary small" onClick={() => shareEvent(event)}>{t('eventsShare')}</button><button type="button" className="button secondary small" onClick={() => viewDetails(event.id)}>{t('viewDetails')}</button>{displayedAvailability > 0 && price !== null && <button type="button" className="button small" onClick={() => viewDetails(event.id)}>{price === 0 ? t('registerFreeTicket') : t('eventsBookNow')}</button>}</div>
              </div>
            </article>;
          })}
        </div>
        {eventShareMessage && <p className="event-inline-message" role="status">{eventShareMessage}</p>}
      </> : <div className="empty panel event-empty-state"><strong>{t('emptyTitle')}</strong><span>{t('emptyMessage')}</span></div>}
      {pagination.total > 0 && <div className="pagination-row" aria-label={t('eventPages')}>
        <span className="event-page-count">{t('showingEventsRange')
          .replace('{from}', Math.min(pagination.total, (pagination.page - 1) * pagination.limit + 1).toLocaleString(language === 'am' ? 'am-ET' : 'en-US'))
          .replace('{to}', Math.min(pagination.total, pagination.page * pagination.limit).toLocaleString(language === 'am' ? 'am-ET' : 'en-US'))
          .replace('{total}', pagination.total.toLocaleString(language === 'am' ? 'am-ET' : 'en-US'))}</span>
        <div className="event-page-controls">
          <button className="button secondary small" type="button" disabled={pagination.page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>{t('previous')}</button>
          {pageNumbers.map((pageNumber) => <button key={pageNumber} className={`button small event-page-number ${pageNumber === pagination.page ? 'active' : 'secondary'}`} type="button" aria-current={pageNumber === pagination.page ? 'page' : undefined} onClick={() => setPage(pageNumber)}>{pageNumber}</button>)}
          <button className="button secondary small" type="button" disabled={pagination.page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>{t('next')}</button>
        </div>
      </div>}

      {detailsLoading && <div className="loading" role="status"><span className="spinner" />{t('detailLoading')}</div>}
      {detailsError && <div className="alert error" role="alert">{detailsError}</div>}
      {selectedEvent && <article className="info-card event-detail-card" aria-live="polite">
        <div className="event-detail-header"><div><p className="eyebrow">{t('viewDetails')}</p><h3>{selectedEvent.title}</h3></div><button type="button" className="button secondary small" onClick={() => openPackageRequest(selectedEvent)}>{t('requestPackages')}</button></div>
        <p>{selectedEvent.description || t('detailsUnavailable')}</p>
        <div className="detail-meta-grid">
          <div><span>{t('category')}</span><strong>{selectedEvent.type ? translateEventCategory(selectedEvent.type) : '—'}</strong></div><div><span>{t('location')}</span><strong>{selectedEvent.location || t('locationTbd')}</strong></div>
          <div><span>{t('date')}</span><strong>{formatEventDate(selectedEvent.startDate, language) || t('dateTbd')}</strong></div><div><span>{t('budget')}</span><strong>{formatEventBudget(selectedEvent.budget, language) || '—'}</strong></div>
          <div><span>{t('status')}</span><strong>{selectedEvent.status || '—'}</strong></div>
        </div>
      </article>}

      <section className="event-highlight-section" aria-labelledby="event-highlight-title">
        <div className="event-highlight-heading"><p className="eyebrow">{t('eventHighlight')}</p></div>
        {featured ? <article className="event-highlight-content"><div><h3 id="event-highlight-title">{featured.title}</h3><span>{featured.type ? translateEventCategory(featured.type) : '—'}</span></div><dl className="detail-meta-grid"><div><dt>{t('category')}</dt><dd>{featured.type ? translateEventCategory(featured.type) : '—'}</dd></div><div><dt>{t('location')}</dt><dd>{featured.location || t('locationTbd')}</dd></div><div><dt>{t('date')}</dt><dd>{formatEventDate(featured.startDate, language) || t('dateTbd')}</dd></div><div><dt>{t('budget')}</dt><dd>{formatEventBudget(featured.budget, language) || '—'}</dd></div></dl><button type="button" className="button" onClick={() => openPackageRequest(featured)}>{t('requestPackages')}</button></article> : featuredLoading ? <div className="loading" role="status"><span className="spinner" />{t('detailLoading')}</div> : featuredError ? <div className="alert error" role="alert">{featuredError}</div> : <p>{t('noFeatured')}</p>}
      </section>
    </>}
  </div>

  {requestEvent && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !requestBusy && setRequestEvent(null)}><form className="modal event-request-modal" role="dialog" aria-modal="true" aria-labelledby="package-request-heading" onSubmit={submitPackageRequest}>
    <div className="modal-head"><h2 id="package-request-heading">{t('requestTitle')}</h2><button className="icon-button" type="button" onClick={() => setRequestEvent(null)} aria-label={t('cancel')}><X size={18}/></button></div>
    <div className="modal-body">{requestEvent.id ? <><p><strong>{t('selectedEvent')}:</strong> {requestEvent.title}</p><p>{requestEvent.location || t('locationTbd')} · {formatEventDate(requestEvent.startDate, language) || t('dateTbd')}</p></> : <>
      <label className="field"><span>{t('eventTitle')}</span><input name="event_title" minLength="2" maxLength="180" required value={requestForm.event_title} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('eventType')}</span><input name="event_type" maxLength="80" value={requestForm.event_type} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('requestedDate')}</span><input name="requested_date" type="datetime-local" value={requestForm.requested_date} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('requestedLocation')}</span><input name="requested_location" maxLength="120" value={requestForm.requested_location} onChange={updateRequestField}/></label>
    </>}
      <label className="field"><span>{t('requesterName')}</span><input name="requester_name" autoComplete="name" minLength="2" maxLength="160" required value={requestForm.requester_name} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('requesterEmail')}</span><input name="requester_email" type="email" autoComplete="email" maxLength="254" required value={requestForm.requester_email} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('serviceCategory')}</span><input name="service_category" maxLength="80" value={requestForm.service_category} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('guestCount')}</span><input name="guest_count" type="number" min="1" max="50000" step="1" value={requestForm.guest_count} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('preferredBudget')}</span><input name="budget" type="number" min="0" max="9999999999.99" step="0.01" value={requestForm.budget} onChange={updateRequestField}/></label>
      <label className="field"><span>{t('notes')}</span><textarea name="notes" maxLength="2000" rows="3" value={requestForm.notes} onChange={updateRequestField}/></label>
      {requestError && <div className="alert error" role="alert">{requestError}</div>}{requestSuccess && <div className="alert success" role="status">{requestSuccess}</div>}
    </div>
    <div className="modal-foot"><button type="button" className="button secondary" disabled={requestBusy} onClick={() => setRequestEvent(null)}>{t('cancel')}</button><button className="button" disabled={requestBusy || Boolean(requestSuccess)}>{requestBusy ? t('sending') : t('submitRequest')}</button></div>
  </form></div>}
  </main>;
}

function QuoteRequestModal({ service, services = [service], vendorId = service?.vendorId, user, onNavigate, onClose, title = 'Request a quote' }) {
  const activeServices = (Array.isArray(services) ? services : [service])
    .filter((item) => item && item.published !== false && item.visibility !== 'private');
  const [serviceId, setServiceId] = useState(String(service?.id || ''));
  const [form, setForm] = useState({
    eventType: '',
    eventName: '',
    eventDate: '',
    eventLocation: '',
    contactPhone: user?.phone || '',
    guestCount: '',
    budget: '',
    requiredServices: '',
    additionalRequirements: '',
    message: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const requestKey = useRef(window.crypto?.randomUUID?.() || '');
  const selectedService = activeServices.find((item) => String(item.id) === serviceId) || service;
  const minimumEventDate = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  function updateField(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
    setSuccess('');
    setError('');
    requestKey.current = window.crypto?.randomUUID?.() || '';
  }

  function updateService(event) {
    setServiceId(event.target.value);
    setSuccess('');
    setError('');
    requestKey.current = window.crypto?.randomUUID?.() || '';
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (!user) {
      sessionStorage.setItem('eventhub_after_login', window.location.pathname);
      onNavigate('/login');
      return;
    }
    if (!['customer', 'provider'].includes(user.role)) {
      setError('Only customer and organizer accounts can request quotes.');
      return;
    }
    if (!selectedService?.id || (vendorId && Number(selectedService.vendorId) !== Number(vendorId))) {
      setError('Select a service offered by this vendor.');
      return;
    }
    if (new Date(form.eventDate).getTime() <= Date.now()) {
      setError('Choose a future event date and time.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        vendorId: Number(vendorId || selectedService.vendorId),
        serviceId: Number(selectedService.id),
        ...(requestKey.current ? { requestKey: requestKey.current } : {}),
        ...(form.eventName.trim() ? { eventName: form.eventName.trim() } : {}),
        eventDate: form.eventDate,
        eventLocation: form.eventLocation.trim(),
        eventType: form.eventType.trim(),
        contactPhone: form.contactPhone.trim(),
        ...(form.guestCount ? { guestCount: Number(form.guestCount) } : {}),
        ...(form.budget ? { budget: Number(form.budget) } : {}),
        requiredServices: form.requiredServices.trim(),
        additionalRequirements: form.additionalRequirements.trim(),
        message: form.message.trim(),
      };
      const response = await api('/platform/service-quote-requests', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (!response?.data?.id) throw new Error('The server did not confirm that your request was saved.');
      setSuccess(`Request #${response.data.id} was saved. Track its status in your dashboard quotations.`);
    } catch (issue) {
      setError(issue.message || 'Unable to send the quote request.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <form className="modal quote-request-modal" role="dialog" aria-modal="true" aria-labelledby="quote-request-title" onSubmit={submit}>
      <div className="modal-head"><h2 id="quote-request-title">{title}</h2><button className="icon-button" type="button" onClick={onClose} aria-label="Close" disabled={busy}><X size={18}/></button></div>
      <div className="modal-body">
        <p><strong>{selectedService?.vendorName || service?.vendorName}</strong></p>
        {activeServices.length > 1
          ? <label className="field"><span>Service</span><select name="serviceId" required value={serviceId} onChange={updateService}>{activeServices.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
          : <p className="quote-selected-service"><strong>Service:</strong> {selectedService?.title}</p>}
        <label className="field"><span>Customer full name</span><input value={user?.full_name || ''} readOnly aria-readonly="true" /></label>
        <label className="field"><span>Contact phone</span><input name="contactPhone" type="tel" autoComplete="tel" minLength="7" maxLength="30" pattern="\+?[0-9][0-9 ()-]{5,28}" required value={form.contactPhone} onChange={updateField} /></label>
        <label className="field"><span>Event type</span><input name="eventType" minLength="2" maxLength="80" required value={form.eventType} onChange={updateField} placeholder="Wedding, conference, celebration..." /></label>
        <label className="field"><span>Event name (optional)</span><input name="eventName" maxLength="180" value={form.eventName} onChange={updateField}/></label>
        <label className="field"><span>Event date</span><input name="eventDate" type="datetime-local" min={minimumEventDate} required value={form.eventDate} onChange={updateField}/></label>
        <label className="field"><span>Event location</span><input name="eventLocation" maxLength="120" required value={form.eventLocation} onChange={updateField}/></label>
        <label className="field"><span>Expected guest count (optional)</span><input name="guestCount" type="number" min="1" max="100000" step="1" value={form.guestCount} onChange={updateField}/></label>
        <label className="field"><span>Budget range in {selectedService?.currency || 'ETB'} (optional)</span><input name="budget" type="number" min="0" max="100000000" step="0.01" value={form.budget} onChange={updateField}/></label>
        <label className="field"><span>Required services / scope</span><textarea name="requiredServices" rows="2" maxLength="1000" value={form.requiredServices} onChange={updateField}/></label>
        <label className="field"><span>Additional requirements</span><textarea name="additionalRequirements" rows="3" maxLength="2000" value={form.additionalRequirements} onChange={updateField}/></label>
        <label className="field"><span>Message to vendor</span><textarea name="message" rows="3" maxLength="2000" value={form.message} onChange={updateField}/></label>
        <section className="quote-request-summary" aria-label="Review request details"><h3>Review request</h3><p><strong>Provider and service:</strong> {selectedService?.vendorName} · {selectedService?.title}</p><p><strong>Event:</strong> {form.eventType || 'Event type'}{form.eventName ? ` · ${form.eventName}` : ''}{form.eventDate ? ` · ${form.eventDate.replace('T', ' ')}` : ''}</p><p><strong>Location:</strong> {form.eventLocation || 'Not entered'}{form.guestCount ? ` · ${form.guestCount} guests` : ''}</p><p><strong>Budget:</strong> {form.budget ? `${selectedService?.currency || 'ETB'} ${Number(form.budget).toLocaleString()}` : 'Not specified'}</p></section>
        {error && <div className="alert error" role="alert">{error}</div>}
        {success && <div className="alert success" role="status">{success}</div>}
      </div>
      <div className="modal-foot"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>{success ? 'Done' : 'Cancel'}</button>{!success && <button className="button" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>}</div>
    </form>
  </div>;
}

function ProviderQuoteResponseForm({ quote, onResponded }) {
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function respond(event, status) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await api(`/platform/quotations/${quote.id}/respond`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          ...(status === 'sent' ? { amount: Number(amount) } : {}),
          notes,
        }),
      });
      onResponded(response.data);
    } catch (issue) {
      setError(issue.message || 'Unable to respond to this request.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="vendor-quote-response" onSubmit={(event) => respond(event, 'sent')}>
    {quote.notes && <small>{quote.notes}</small>}
    <label className="field"><span>Quote amount ({quote.currency || 'ETB'})</span><input type="number" min="0" max="100000000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required/></label>
    <label className="field"><span>Response details</span><textarea rows="2" maxLength="2000" value={notes} onChange={(event) => setNotes(event.target.value)}/></label>
    {error && <div className="alert error" role="alert">{error}</div>}
    <div className="card-actions"><button className="button small" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send quote'}</button><button className="button secondary small" type="button" disabled={busy} onClick={(event) => respond(event, 'declined')}>Decline</button></div>
  </form>;
}

function ServiceDetailPage({ serviceId, user, onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [service, setService] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [serviceComparisonSelection] = useState(() => {
    try { return { ids: getComparedServiceIds(), error: '' }; }
    catch (issue) { return { ids: [], error: issue.message || 'Service comparison could not be read.' }; }
  });
  const [comparedServiceIds, setComparedServiceIds] = useState(serviceComparisonSelection.ids);
  const [actionError, setActionError] = useState(serviceComparisonSelection.error);
  const [actionNotice, setActionNotice] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadService() {
      setLoading(true);
      setError('');
      try {
        const response = await api(`/platform/services/${encodeURIComponent(serviceId)}`);
        if (active) setService(response.data || null);
      } catch (issue) {
        if (active) {
          setService(null);
          setError(issue.message || 'Unable to load this service.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    loadService();
    return () => { active = false; };
  }, [serviceId, reloadToken]);

  useEffect(() => {
    if (user?.role !== 'customer') {
      setSaved(false);
      return undefined;
    }
    let active = true;
    api('/customer/saved-services')
      .then((response) => {
        if (active) setSaved((response.data || []).some((item) => Number(item.id) === Number(serviceId)));
      })
      .catch((issue) => {
        if (active) setActionError(issue.message || 'Saved services could not be loaded.');
      });
    return () => { active = false; };
  }, [serviceId, user?.role]);

  async function toggleSavedService() {
    if (user?.role !== 'customer') return;
    setFavoriteLoading(true);
    setActionError('');
    setActionNotice('');
    try {
      await api(saved ? `/customer/saved-services/${service.id}` : '/customer/saved-services', {
        method: saved ? 'DELETE' : 'POST',
        ...(saved ? {} : { body: JSON.stringify({ serviceId: Number(service.id) }) }),
      });
      setSaved(!saved);
      setActionNotice(saved ? t('customerServiceRemoved') : t('customerServiceSaved'));
    } catch (issue) {
      setActionError(issue.message || 'This service could not be updated in your saved services.');
    } finally {
      setFavoriteLoading(false);
    }
  }

  function toggleServiceCompare() {
    setActionError('');
    try {
      const result = toggleComparedService(service.id);
      setComparedServiceIds(result.ids);
      setActionNotice(result.limitReached ? t('customerCompareLimit') : '');
    } catch (issue) {
      setActionError(issue.message || 'Service comparison could not be updated.');
    }
  }

  if (loading) return <main className="page-shell"><div className="loading" role="status"><span className="spinner"/>{t('loadingServices')}</div></main>;
  if (error || !service) return <main className="page-shell"><div className="empty panel"><strong>Service unavailable</strong><span>{error || 'This service is no longer available.'}</span>{error && <button className="button secondary" type="button" onClick={() => setReloadToken((value) => value + 1)}>{t('retry')}</button>}<button className="button secondary" type="button" onClick={() => onNavigate('/services')}>Back to Services</button></div></main>;

  const availabilityItems = withStableKeys(
    (Array.isArray(service.availability) ? service.availability : []).filter((entry) => entry?.date != null),
    (entry) => String(entry.date),
  );
  const reviewItems = withStableKeys(service.reviews || [], (review) => review.id ?? JSON.stringify([
    review.createdAt ?? null,
    review.customerName ?? null,
    review.rating ?? null,
    review.comment ?? '',
  ]));

  return <main className="page-shell"><div className="content-stack">
    <button className="text-action" type="button" onClick={() => onNavigate('/services')}>← Back to Services</button>
    <div className="public-vendor-gallery">{service.images?.length
      ? service.images.map((image) => <ProviderMedia key={image.id} src={image.url} alt={image.name || service.title} loading="lazy" />)
      : <ProviderMedia className="public-service-image" src={null} alt={service.title || t('publicServiceImageUnavailable')} />}</div>
    <section className="info-card wide"><p className="eyebrow">{service.category}</p><h1>{service.title}</h1><p>{service.description}</p><div className="detail-meta-grid">
      <div><span>Provider</span><strong>{service.vendorId ? <button className="text-action" type="button" onClick={() => onNavigate(`/vendors/${service.vendorId}`)}>{service.vendorName}</button> : service.vendorName}</strong></div>
      <div><span>Location</span><strong>{service.city || t('serviceAreaRequest')}</strong></div>
      <div><span>Starting price</span><strong>{service.price !== null && service.price !== undefined ? `${service.currency} ${Number(service.price).toLocaleString()}` : t('priceOnRequest')}</strong></div>
      {service.reviewCount > 0 && <div><span>Customer rating</span><strong>{Number(service.rating).toFixed(1)} / 5 ({service.reviewCount})</strong></div>}
      {service.available && <div><span>Availability</span><strong>{t('publicAvailableNow')}</strong></div>}
    </div>{service.vendorProfile?.description && <p className="public-vendor-description">{service.vendorProfile.description}</p>}
      {actionError && <div className="alert error" role="alert">{actionError}</div>}
      {actionNotice && <div className="alert success" role="status">{actionNotice}</div>}
      <div className="card-actions">
        <button className="button" type="button" onClick={() => {
          if (!user) onNavigate('/login');
          else if (user.role === 'customer') setBookingOpen(true);
          else setActionError(t('customerBookingCustomerOnly'));
        }}>{t('customerBookService')}</button>
        <button className="button secondary" type="button" onClick={() => setRequestOpen(true)}>{t('customerRequestQuotation')}</button>
        {service.vendorId && <button className="button secondary" type="button" onClick={() => onNavigate(`/vendors/${service.vendorId}`)}>{t('publicContactProvider')}</button>}
        {user?.role === 'customer' && <button className="button secondary" type="button" aria-pressed={saved} disabled={favoriteLoading} onClick={toggleSavedService}>{saved ? t('customerSaved') : t('customerSaveService')}</button>}
        <button className="button secondary" type="button" aria-pressed={comparedServiceIds.includes(Number(service.id))} onClick={toggleServiceCompare}>{comparedServiceIds.includes(Number(service.id)) ? t('customerRemoveCompare') : t('customerCompareServices')}</button>
      </div>
    </section>
    <section className="panel"><div className="panel-header"><h2>Service packages</h2></div>
      {service.packages?.length ? <div className="card-grid">{service.packages.map((item) => <article className="info-card" key={item.id}><h3>{item.name}</h3><p>{item.description || t('customServicePackage')}</p><strong>{item.currency} {Number(item.price).toLocaleString()}</strong><small>Minimum booking: {item.minimumBooking}</small>{item.includedFeatures?.length > 0 && <ul>{item.includedFeatures.map((feature) => <li key={feature}>{feature}</li>)}</ul>}{item.extras?.length > 0 && <div className="public-package-extras"><strong>Optional extras</strong>{item.extras.map((extra) => <p key={extra.name}>{extra.name} · {item.currency} {Number(extra.price).toLocaleString()} {extra.description && `· ${extra.description}`}</p>)}</div>}</article>)}</div> : <p>No packages are published for this service yet.</p>}
    </section>
    {availabilityItems.length > 0 && <section className="panel"><div className="panel-header"><h2>Availability</h2></div><div className="list-stack">{availabilityItems.map(({ item: entry, key }) => <div className="list-card" key={key}><strong>{String(entry.date).slice(0, 10)}</strong><span>{entry.status}</span></div>)}</div></section>}
    <section className="panel"><div className="panel-header"><h2>Customer reviews</h2></div>
      {reviewItems.length ? <div className="list-stack">{reviewItems.map(({ item: review, key }) => <article className="list-card" key={key}><div><strong>{review.customerName} · {'★'.repeat(review.rating)}</strong><small>{review.comment || 'Rating submitted'}</small></div></article>)}</div> : <p>No published reviews are available for this service yet.</p>}
    </section>
    {service.relatedServices?.length > 0 && <section className="panel"><div className="panel-header"><h2>{t('customerRelatedServices')}</h2></div><div className="card-grid">{service.relatedServices.map((related) => <article className="info-card" key={related.id}><h3>{related.title}</h3><p>{related.category} · {related.vendorName}</p><p>{related.description}</p><strong>{related.price == null ? t('priceOnRequest') : `${related.currency} ${Number(related.price).toLocaleString()}`}</strong><button className="button secondary small" type="button" onClick={() => onNavigate(`/services/${related.id}`)}>{t('customerViewDetails')}</button></article>)}</div></section>}
  </div>{requestOpen && <QuoteRequestModal service={service} user={user} onNavigate={onNavigate} onClose={() => setRequestOpen(false)} title={t('customerRequestQuotation')}/>}
    {bookingOpen && <ProviderBookingRequestModal service={service} onNavigate={onNavigate} onClose={() => setBookingOpen(false)} />}
  </main>;
}

function ProviderMedia({ src, alt, className = '', loading = 'lazy' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return <div className={`media-placeholder ${className}`} role="img" aria-label={`${alt} image unavailable`} />;
  }
  return <img
    className={className}
    src={resolveApiAssetUrl(src)}
    alt={alt}
    loading={loading}
    onError={() => setFailed(true)}
  />;
}

function ProviderBookingRequestModal({ service, onNavigate, onClose }) {
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    let active = true;
    api('/customer/events').then((response) => {
      if (!active) return;
      const availableEvents = (Array.isArray(response.data) ? response.data : []).filter((event) => (
        ['active', 'published', 'upcoming', 'open'].includes(String(event.status || '').toLowerCase())
        && new Date(String(event.startDate || event.date || '').replace(' ', 'T')).getTime() > Date.now()
      ));
      setEvents(availableEvents);
    }).catch((issue) => {
      if (active) setError(issue.message || 'Your events could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await api('/platform/bookings', {
        method: 'POST',
        body: JSON.stringify({ eventId: Number(eventId), serviceId: Number(service.id), notes }),
      });
      setSuccess(`Booking request ${response?.data?.reference || ''} was created with status ${response?.data?.status || 'requested'}.`);
    } catch (issue) {
      setError(issue.message || 'The booking request could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
    <form className="modal" onSubmit={submit} role="dialog" aria-modal="true" aria-label="Request provider booking">
      <div className="modal-head"><h2>Request a booking</h2><button className="icon-button" type="button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></div>
      <div className="modal-body">
        {success ? <p role="status">{success} You can track it in your bookings.</p> : <>
          <p>{service.title} · {service.vendorName}{service.price != null ? ` · ${service.currency || 'ETB'} ${Number(service.price).toLocaleString()}` : ''}</p>
          <p className="muted">The booking API verifies availability and price when you submit. Your request remains pending vendor confirmation.</p>
          {loading ? <div className="loading" role="status"><span className="spinner"/>Loading your events…</div> : events.length ? <label className="field"><span>Event</span><select required value={eventId} onChange={(change) => setEventId(change.target.value)}><option value="">Choose an event</option>{events.map((item) => <option value={item.id} key={item.id}>{item.title} · {new Date(String(item.startDate || item.date).replace(' ', 'T')).toLocaleDateString()}</option>)}</select></label> : <div className="empty panel"><strong>No future events are open for booking.</strong><button className="text-action" type="button" onClick={() => onNavigate('/customer/dashboard?view=events')}>Create or update an event</button></div>}
          {events.length > 0 && <label className="field"><span>Requirements (optional)</span><textarea maxLength={500} value={notes} onChange={(change) => setNotes(change.target.value)}/></label>}
          {error && <div className="alert error" role="alert">{error}</div>}
        </>}
      </div>
      <div className="modal-foot">{success
        ? <><button className="button secondary" type="button" onClick={onClose}>Close</button><button className="button" type="button" onClick={() => onNavigate('/customer/dashboard?view=bookings')}>View bookings</button></>
        : <><button className="button secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button" type="submit" disabled={busy || loading || !eventId || !events.length}>{busy ? 'Sending…' : 'Send booking request'}</button></>}
      </div>
    </form>
  </div>;
}

function ProviderDetailPage({ vendorId, user, onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [vendor, setProvider] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [requestService, setRequestService] = useState(null);
  const [bookingService, setBookingService] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadProvider() {
      try {
        setLoading(true);
        setError('');
        setNotFound(false);
        const response = await api(`/platform/vendors/${vendorId}`, { signal: controller.signal });
        setProvider(response.data || null);
      } catch (issue) {
        if (issue.name !== 'AbortError') {
          setProvider(null);
          setNotFound(issue.response?.status === 404 || issue.status === 404);
          setError(issue.message || 'Unable to load this vendor profile.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    loadProvider();
    return () => controller.abort();
  }, [vendorId, reloadToken]);

  if (loading) {
    return <main className="page-shell"><div className="content-stack"><div className="info-card wide"><div className="loading"><span className="spinner" />{t('loadingProviderProfile')}</div></div></div></main>;
  }

  if (error || !vendor) {
    return <main className="page-shell"><div className="content-stack"><div className="info-card wide danger-card"><p className="eyebrow">{t('profileUnavailable')}</p><h2>{notFound ? t('vendorNotFound') : 'Unable to load vendor profile'}</h2><p>{error ? translateText(error, language) : t('vendorUnavailable')}</p>{!notFound && <button className="button secondary" type="button" onClick={() => setReloadToken((token) => token + 1)}>Retry</button>}<button className="button" type="button" onClick={() => onNavigate('/vendors')}>{t('browseAllProviders')}</button></div></div></main>;
  }

  const reviewItems = withStableKeys(vendor.reviews || [], (review) => review.id ?? JSON.stringify([
    review.createdAt ?? null,
    review.customerName ?? null,
    review.rating ?? null,
    review.comment ?? '',
  ]));
  const availabilityItems = withStableKeys(
    (Array.isArray(vendor.availability) ? vendor.availability : []).filter((entry) => entry?.date != null),
    (entry) => String(entry.date),
  );

  return <main className="page-shell"><div className="content-stack"><div className="section-header"><div><p className="eyebrow">{t('vendorProfile')}</p><h2>{vendor.business_name || vendor.name}</h2></div><button className="button secondary small" type="button" onClick={() => onNavigate('/vendors')}>{t('browseAllProviders')}</button></div>
    <article className="info-card wide">
      <div className="profile-panel">
        <ProviderMedia className="public-vendor-logo" src={vendor.logoUrl || vendor.coverImageUrl} alt={`${vendor.business_name || vendor.name} profile`} />
        <div>
          <h3>{vendor.business_name || vendor.name}</h3>
          <p className="muted">{vendor.category || 'Event services'} • {vendor.city || t('locationAvailable')}</p>
          <p>{vendor.verified && <span className="verify-badge-inline">{t('verified')}</span>} {vendor.reviewCount > 0 ? `${vendor.reviewCount} ${t('vendorReviews')} • ★ ${Number(vendor.rating).toFixed(1)}` : 'No published reviews yet'}</p>
        </div>
        <div className="vendor-compare-actions">
          <button className="button secondary small" type="button" onClick={() => onNavigate(`/contact?vendor=${encodeURIComponent(vendor.business_name || vendor.name || 'vendor')}`)}>Contact Provider</button>
          {vendor.services?.some((service) => service.published !== false && service.visibility !== 'private') && <button className="button" type="button" onClick={() => setRequestService(vendor.services.find((service) => service.published !== false && service.visibility !== 'private'))}>Request Quote</button>}
        </div>
      </div>
      <div className="report-grid" style={{ marginTop: '18px' }}>
        <div className="info-card"><h3>{t('about')}</h3><p className="vendor-description">{vendor.description || 'No business description has been provided.'}</p></div>
        <div className="info-card"><h3>{t('startingFrom')}</h3><p>{vendor.priceFrom !== null && vendor.priceFrom !== undefined ? `${vendor.currency || 'ETB'} ${Number(vendor.priceFrom).toLocaleString()}` : t('priceOnRequest')}</p></div>
        <div className="info-card"><h3>{t('location')}</h3><p>{vendor.city || t('serviceAreaRequest')}</p></div>
      </div>
    </article>

    {vendor.coverImageUrl && <ProviderMedia className="public-vendor-cover" src={vendor.coverImageUrl} alt={`${vendor.business_name || vendor.name} cover`} />}
    {vendor.portfolio?.length > 0 && <section className="panel"><div className="panel-header"><h3>Portfolio</h3></div><div className="public-vendor-gallery">{vendor.portfolio.map((image) => <button className="vendor-gallery-item" key={image.id} type="button" onClick={() => setPreviewImage(image)} aria-label={`Preview ${image.name || 'vendor portfolio image'}`}><ProviderMedia src={image.url} alt={image.name || 'Provider portfolio'} /></button>)}</div></section>}

    <section className="content-stack">
      <div className="section-header compact-header"><div><p className="eyebrow">{t('publishedServices')}</p><h2>{t('availableServicePackages')}</h2></div></div>
      {Array.isArray(vendor.services) && vendor.services.length ? <div className="card-grid">{vendor.services.filter((service) => service && service.published !== false && service.visibility !== 'private').map((service) => <article key={service.id} className="info-card vendor-profile-service">
        {service.images?.[0] && <ProviderMedia className="vendor-service-image" src={service.images[0].url} alt={`${service.title} portfolio`} />}
        <p className="eyebrow">{service.category || vendor.category}</p><h3>{service.title}</h3><p className="vendor-description">{service.description || 'No service description has been provided.'}</p>
        <div className="pricing-row"><strong>{service.price !== null && service.price !== undefined ? `${service.currency} ${Number(service.price).toLocaleString()}${service.packages?.length ? ' · starting price' : ''}` : t('priceOnRequest')}</strong><div className="customer-actions"><button className="button secondary small" type="button" onClick={() => setRequestService(service)}>Request Quote</button>{user?.role === 'customer' && Number(service.price) > 0 && <button className="button small" type="button" onClick={() => setBookingService(service)}>Request booking</button>}</div></div>
        {service.packages?.length > 0 && <div className="vendor-package-list"><h4>Packages</h4>{service.packages.map((item) => <div className="vendor-package-detail" key={item.id}><strong>{item.name} · {item.currency} {Number(item.price).toLocaleString()}</strong>{item.description && <p>{item.description}</p>}{item.includedFeatures?.length > 0 && <ul>{item.includedFeatures.map((feature) => <li key={feature}>{feature}</li>)}</ul>}{item.extras?.length > 0 && <p>Extras: {item.extras.map((extra) => `${extra.name} (${item.currency} ${Number(extra.price).toLocaleString()})`).join(', ')}</p>}</div>)}</div>}
      </article>)}</div> : <div className="empty-card">{t('noPublishedServices')}</div>}
    </section>
    <section className="panel"><div className="panel-header"><div><h3>Customer reviews</h3><p>{vendor.reviewCount || 0} published reviews · {vendor.reviewCount > 0 ? `${Number(vendor.rating).toFixed(1)} / 5` : 'No rating yet'}</p></div></div><div className="vendor-rating-distribution">{[5, 4, 3, 2, 1].map((rating) => <div key={rating}><span>{rating} stars</span><meter min="0" max={Math.max(1, vendor.reviewCount || 0)} value={vendor.ratingDistribution?.[rating] || 0} /><span>{vendor.ratingDistribution?.[rating] || 0}</span></div>)}</div>{reviewItems.length > 0 ? <div className="list-stack">{reviewItems.map(({ item: review, key }) => <article className="list-card" key={key}><div><strong>{review.customerName} · {'★'.repeat(review.rating)}</strong><small>{review.comment || 'Rating submitted'}</small></div></article>)}</div> : <p>No published reviews are available yet.</p>}</section>
    <section className="panel"><div className="panel-header"><h3>Availability</h3></div>{availabilityItems.length > 0 ? <div className="list-stack">{availabilityItems.map(({ item: entry, key }) => <div className="list-card" key={key}><strong>{String(entry.date).slice(0, 10)}</strong><span>{entry.status}</span></div>)}</div> : <p>No upcoming availability dates have been published.</p>}</section>
  </div>{requestService && <QuoteRequestModal service={requestService} services={vendor.services} vendorId={vendor.id} user={user} onNavigate={onNavigate} onClose={() => setRequestService(null)}/>}
  {bookingService && user?.role === 'customer' && <ProviderBookingRequestModal service={bookingService} onNavigate={onNavigate} onClose={() => setBookingService(null)}/>}
  {previewImage && <div className="overlay vendor-image-preview" role="dialog" aria-modal="true" aria-label="Provider image preview" onMouseDown={(event) => event.target === event.currentTarget && setPreviewImage(null)}><button className="icon-button" type="button" onClick={() => setPreviewImage(null)} aria-label="Close image preview"><X size={18}/></button><ProviderMedia src={previewImage.url} alt={previewImage.name || 'Provider portfolio'} loading="eager" /></div>}</main>;
}

function ProvidersPage({ onNavigate, user, currentPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const initialParams = new URLSearchParams(String(currentPath).split('?')[1] || '');
  const [vendors, setProviders] = useState([]);
  const [categoryOptions, setCategoryOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const initialFilters = getListingFiltersFromPath(currentPath);
  const [searchInput, setSearchInput] = useState(initialFilters.search);
  const [search, setSearch] = useState(initialFilters.search);
  const [category, setCategory] = useState(initialFilters.category || 'all');
  const [location, setLocation] = useState(initialFilters.location);
  const [minPrice, setMinPrice] = useState(initialParams.get('minPrice') || '');
  const [maxPrice, setMaxPrice] = useState(initialParams.get('maxPrice') || '');
  const [minRating, setMinRating] = useState(initialParams.get('minRating') || '');
  const [availableOnly, setAvailableOnly] = useState(initialParams.get('availableOnly') === 'true');
  const [sort, setSort] = useState(initialParams.get('sort') || 'recommended');
  const [featuredOnly, setFeaturedOnly] = useState(initialParams.get('filter') === 'featured');
  const [verifiedOnly, setVerifiedOnly] = useState(initialParams.get('verified') === 'true');
  const [page, setPage] = useState(initialFilters.page);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0, limit: 12 });
  const [notice, setNotice] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [categoryRetry, setCategoryRetry] = useState(0);
  const [filterError, setFilterError] = useState('');
  const [requestProvider, setRequestProvider] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [comparisonSelection] = useState(() => {
    try { return { ids: getComparedProviderIds(), error: '' }; }
    catch (issue) { return { ids: [], error: issue.message || 'Saved comparison data could not be read.' }; }
  });
  const [comparedProviderIds, setComparedProviderIds] = useState(comparisonSelection.ids);
  const [compareNotice, setCompareNotice] = useState(comparisonSelection.error);
  const lastRoutePath = useRef(currentPath);
  const vendorSearchInputRef = useRef(null);

  useEffect(() => {
    if (lastRoutePath.current === currentPath) return;
    lastRoutePath.current = currentPath;
    const filters = getListingFiltersFromPath(currentPath);
    setSearchInput(filters.search);
    setSearch(filters.search);
    setCategory(filters.category || 'all');
    setLocation(filters.location);
    setPage(filters.page);
    const params = new URLSearchParams(String(currentPath).split('?')[1] || '');
    setMinPrice(params.get('minPrice') || '');
    setMaxPrice(params.get('maxPrice') || '');
    setMinRating(params.get('minRating') || '');
    setAvailableOnly(params.get('availableOnly') === 'true');
    setSort(params.get('sort') || 'recommended');
    setFeaturedOnly(params.get('filter') === 'featured');
    setVerifiedOnly(params.get('verified') === 'true');
  }, [currentPath]);

  useEffect(() => {
    const params = new URLSearchParams(String(currentPath).split('?')[1] || '');
    if (params.get('focus') !== 'search') return undefined;
    const frame = requestAnimationFrame(() => {
      vendorSearchInputRef.current?.focus({ preventScroll: true });
      vendorSearchInputRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentPath]);

  const fetchProviders = useCallback(async (nextPage, nextFilters, signal) => {
    setLoading(true);
    setNotice('');
    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: '12', sort: nextFilters.sort || 'recommended' });
      if (nextFilters.search) params.set('search', nextFilters.search);
      if (nextFilters.category && nextFilters.category !== 'all') params.set('category', nextFilters.category);
      if (nextFilters.location && nextFilters.location !== 'all') params.set('location', nextFilters.location);
      if (nextFilters.minPrice) params.set('minPrice', nextFilters.minPrice);
      if (nextFilters.maxPrice) params.set('maxPrice', nextFilters.maxPrice);
      if (nextFilters.minRating) params.set('minRating', nextFilters.minRating);
      if (nextFilters.verifiedOnly) params.set('verified', 'true');
      if (nextFilters.featuredOnly) params.set('filter', 'featured');
      if (nextFilters.availableOnly) params.set('availableOnly', 'true');
      const response = await api(`/platform/vendors?${params.toString()}`, { signal });
      const payload = response.data || {};
      const vendorRows = Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : [];
      setProviders(vendorRows);
      setPagination({
        page: payload.pagination?.page || 1,
        totalPages: payload.pagination?.totalPages || 1,
        total: payload.pagination?.total || 0,
        limit: payload.pagination?.limit || 12,
      });
    } catch (issue) {
      if (issue.name !== 'AbortError' && !signal?.aborted) {
        setProviders([]);
        setPagination({ page: 1, totalPages: 1, total: 0, limit: 12 });
        setNotice(issue.message || 'Unable to load vendor listings.');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function loadCategories() {
      setCategoryError('');
      try {
        const response = await api('/platform/categories', { signal: controller.signal });
        const payload = response.data || {};
        const rows = Array.isArray(payload.categories) ? payload.categories : Array.isArray(payload.data) ? payload.data : [];
        setCategoryOptions(rows);
      } catch (issue) {
        if (issue.name !== 'AbortError' && !controller.signal.aborted) {
          setCategoryOptions([]);
          setCategoryError(issue.message || 'Unable to load vendor category filters.');
        }
      }
    }
    loadCategories();
    return () => controller.abort();
  }, [categoryRetry]);

  useEffect(() => {
    const controller = new AbortController();
    if (minPrice && maxPrice && Number(maxPrice) < Number(minPrice)) {
      setLoading(false);
      setFilterError('Maximum price must be greater than or equal to minimum price.');
      return () => controller.abort();
    }
    setFilterError('');
    fetchProviders(page, { search, category, location, minPrice, maxPrice, minRating, verifiedOnly, featuredOnly, availableOnly, sort }, controller.signal);
    return () => controller.abort();
  }, [fetchProviders, page, search, category, location, minPrice, maxPrice, minRating, verifiedOnly, featuredOnly, availableOnly, sort, reloadToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category && category !== 'all') params.set('category', category);
    if (location) params.set('location', location);
    if (minPrice) params.set('minPrice', minPrice);
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (minRating) params.set('minRating', minRating);
    if (verifiedOnly) params.set('verified', 'true');
    if (featuredOnly) params.set('filter', 'featured');
    if (availableOnly) params.set('availableOnly', 'true');
    if (sort !== 'recommended') params.set('sort', sort);
    if (page > 1) params.set('page', String(page));
    const query = params.toString();
    window.history.replaceState({}, '', `/vendors${query ? `?${query}` : ''}`);
  }, [search, category, location, minPrice, maxPrice, minRating, verifiedOnly, featuredOnly, availableOnly, sort, page]);

  const handleQuoteRequest = (vendorRecord) => {
    const services = Array.isArray(vendorRecord?.services) ? vendorRecord.services.filter((service) => service && service.published !== false && service.visibility !== 'private') : [];
    if (services.length) setRequestProvider(vendorRecord);
  };

  const handleContactProvider = (vendorRecord) => {
    const vendorName = vendorRecord?.business_name || vendorRecord?.name || 'vendor';
    onNavigate(`/contact?vendor=${encodeURIComponent(vendorName)}`);
  };

  const listingTitle = featuredOnly ? 'Featured Providers'
    : verifiedOnly ? 'Verified Providers'
      : sort === 'popular' ? 'Popular Providers'
        : sort === 'recently-added' ? 'Newly Registered Providers'
          : t('browseProvidersHeading');

  const toggleComparison = (vendorId) => {
    try {
      const result = toggleComparedProvider(vendorId);
      setComparedProviderIds(result.ids);
      setCompareNotice(result.limitReached ? t('navigationCompareLimit') : '');
    } catch (issue) {
      setCompareNotice(issue.message || t('navigationCompareLoadFailed'));
    }
  };

  return <main className="page-shell vendor-directory-page"><div className="content-stack"><div className="section-header"><div><p className="eyebrow">{t('vendorsEyebrow')}</p><h2>{listingTitle}</h2></div>
    <div className="vendor-compare-actions">{comparedProviderIds.length > 0 && <span>{t('navigationCompareSelected').replace('{count}', String(comparedProviderIds.length))}</span>}
      <button className="button secondary small" type="button" disabled={comparedProviderIds.length < 2} onClick={() => onNavigate('/compare')}>{t('navigationCompareSelectedAction')}</button>
    </div></div>
    {compareNotice && <p className="alert" role="status">{compareNotice}</p>}
    {categoryError && <div className="alert error" role="alert"><span>{categoryError}</span><button className="button secondary small" type="button" onClick={() => setCategoryRetry((value) => value + 1)}>Retry</button></div>}
    {filterError && <div className="alert error" role="alert">{filterError}</div>}
    <div className="panel" style={{ padding: '18px 20px' }}>
      <div className="toolbar vendor-directory-toolbar">
        <div className="search-box"><Search size={16}/><input ref={vendorSearchInputRef} id="vendor-directory-search" aria-label={t('searchProviders')} value={searchInput} onChange={(event) => { setPage(1); setSearchInput(event.target.value); }} placeholder={t('searchProviders')} /></div>
        <select className="filter-select" aria-label={t('allCategories')} value={category} onChange={(event) => { setPage(1); setCategory(event.target.value); }}>
          <option value="all">{t('allCategories')}</option>
          {categoryOptions.map((item) => <option key={item.id} value={item.slug || item.name}>{item.name}</option>)}
        </select>
        <input className="filter-select" aria-label="Provider city or location" value={location} onChange={(event) => { setPage(1); setLocation(event.target.value); }} placeholder={t('allLocations')} />
        <input className="filter-select" aria-label="Minimum vendor price" type="number" min="0" value={minPrice} onChange={(event) => { setPage(1); setMinPrice(event.target.value); }} placeholder="Min price" />
        <input className="filter-select" aria-label="Maximum vendor price" type="number" min="0" value={maxPrice} onChange={(event) => { setPage(1); setMaxPrice(event.target.value); }} placeholder="Max price" />
        <select className="filter-select" aria-label="Minimum vendor rating" value={minRating} onChange={(event) => { setPage(1); setMinRating(event.target.value); }}><option value="">Any rating</option><option value="3">3+ stars</option><option value="4">4+ stars</option><option value="4.5">4.5+ stars</option></select>
        <label className="vendor-verified-filter"><input type="checkbox" checked={verifiedOnly} onChange={(event) => { setPage(1); setVerifiedOnly(event.target.checked); }} /> Verified vendors</label>
        <label className="vendor-verified-filter"><input type="checkbox" checked={availableOnly} onChange={(event) => { setPage(1); setAvailableOnly(event.target.checked); }} /> Available</label>
        <select className="filter-select" aria-label="Sort vendors" value={sort} onChange={(event) => { setPage(1); setSort(event.target.value); }}>
          <option value="recommended">{t('recommended')}</option>
          <option value="popular">Most popular</option>
          <option value="highest-rated">{t('highestRated')}</option>
          <option value="most-reviewed">{t('mostReviewed')}</option>
          <option value="price-low">{t('priceLowHigh')}</option>
          <option value="price-high">{t('priceHighLow')}</option>
          <option value="recently-added">Newly registered</option>
        </select>
        <button type="button" className="button secondary small" onClick={() => {
          setPage(1);
          setSearchInput('');
          setSearch('');
          setCategory('all');
          setLocation('');
          setMinPrice('');
          setMaxPrice('');
          setMinRating('');
          const keepVerified = initialParams.get('verified') === 'true' || verifiedOnly || String(currentPath).includes('verified=true');
          setVerifiedOnly(keepVerified);
          setFeaturedOnly(false);
          setAvailableOnly(false);
          setSort('recommended');
        }}>{t('reset')}</button>
      </div>
    </div>

    {loading ? <div className="content-stack" role="status" aria-label="Loading vendor listings"><p className="loading"><span className="spinner" />{t('loadingProviderDirectory')}</p><div className="card-grid">{Array.from({ length: 6 }, (_, index) => <article className="vendor-card vendor-card-skeleton" key={index} aria-hidden="true"><div className="card-image-wrap vendor-skeleton-shimmer" /><div className="card-body"><div className="vendor-skeleton-line short vendor-skeleton-shimmer" /><div className="vendor-skeleton-line vendor-skeleton-shimmer" /><div className="vendor-skeleton-line long vendor-skeleton-shimmer" /></div></article>)}</div></div> : notice ? <div className="info-card wide danger-card" role="alert"><p>{notice}</p><button className="button secondary" type="button" onClick={() => setReloadToken((token) => token + 1)}>Retry</button></div> : vendors.length ? <>
      <div className="card-grid">
        {vendors.map((vendor) => <article key={vendor.id} className="vendor-card">
          <div className="card-image-wrap">
            <ProviderMedia src={vendor.coverImageUrl || vendor.logoUrl} alt={vendor.business_name || vendor.name} />
            {vendor.verified && <span className="verify-badge">{t('verified')}</span>}
          </div>
          <div className="card-body">
            <div className="meta-row"><span>{vendor.category || 'Event services'}</span>{vendor.verified && <span className="verify-badge-inline">{t('verified')}</span>}</div>
            <h3>{vendor.business_name || vendor.name}</h3>
            <p>{vendor.city || t('locationAvailable')}</p>{vendor.description && <p className="vendor-card-description">{vendor.description}</p>}
            {vendor.services?.[0] && <p className="vendor-card-service"><strong>{vendor.services[0].title}</strong>{vendor.services[0].description ? ` · ${vendor.services[0].description}` : ''}</p>}
            <div className="pricing-row"><strong>{vendor.priceFrom !== null && vendor.priceFrom !== undefined ? `${vendor.currency || 'ETB'} ${Number(vendor.priceFrom).toLocaleString()}` : t('requestQuote')}</strong><span>{vendor.reviewCount > 0 ? `★ ${Number(vendor.rating).toFixed(1)} · ` : ''}{vendor.reviewCount} {t('vendorReviews')}</span></div>
            {vendor.available && <p className="vendor-availability-status">Available for new bookings</p>}
            <div className="card-actions">
              <button className="button secondary small" type="button" onClick={() => onNavigate(`/vendors/${vendor.id}`)}>{t('viewProfile')}</button>
              <button className="button secondary small" type="button" aria-pressed={comparedProviderIds.includes(Number(vendor.id))} onClick={() => toggleComparison(vendor.id)}>
                {t(comparedProviderIds.includes(Number(vendor.id)) ? 'navigationRemoveFromCompare' : 'navigationAddToCompare')}
              </button>
              <button className="button secondary small" type="button" onClick={() => handleContactProvider(vendor)}>Contact Provider</button>
              <button className="button small" type="button" disabled={!vendor.services?.some((service) => service && service.published !== false && service.visibility !== 'private')} onClick={() => handleQuoteRequest(vendor)}>Request Quote</button>
            </div>
          </div>
        </article>)}
      </div>

      <div className="pagination"><span>{t('showing')} {vendors.length} {t('of')} {pagination.total || vendors.length} {t('vendorsLabel')}</span><div>
        <button className="icon-button" type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={18}/></button>
        <span>{t('page')} {pagination.page || 1} {t('of')} {Math.max(1, pagination.totalPages || 1)}</span>
        <button className="icon-button" type="button" disabled={page >= (pagination.totalPages || 1)} onClick={() => setPage((value) => Math.min(pagination.totalPages || 1, value + 1))}><ChevronRight size={18}/></button>
      </div></div>
    </> : <div className="vendor-directory-empty" role="status">
      <span className="vendor-directory-empty-icon"><Search size={20} aria-hidden="true" /></span>
      <h3>{t('noProviderMatches')}</h3>
      <p>{t('tryDifferentFilters')}</p>
    </div>}
  </div>{requestProvider && <QuoteRequestModal service={requestProvider.services?.find((service) => service && service.published !== false && service.visibility !== 'private')} services={requestProvider.services} vendorId={requestProvider.id} user={user} onNavigate={onNavigate} onClose={() => setRequestProvider(null)}/>}</main>;
}

function readServicePage(path = '') {
  const params = new URLSearchParams(String(path).split('?')[1] || '');
  return Math.max(1, Number(params.get('page')) || 1);
}

const SERVICE_SORT_OPTIONS = ['recommended', 'relevance', 'popular', 'newest', 'highest-rated', 'most-reviewed', 'price-low', 'price-high', 'alphabetical'];

function readServiceSort(path = '') {
  const params = new URLSearchParams(String(path).split('?')[1] || '');
  const sort = params.get('sort') || 'recommended';
  return SERVICE_SORT_OPTIONS.includes(sort) ? sort : 'recommended';
}

function serviceListingPath(page = 1, search = '', category = '', sort = 'recommended') {
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  if (category) params.set('category', category);
  if (sort !== 'recommended') params.set('sort', sort);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/services${query ? `?${query}` : ''}`;
}

function ServicesPage({ onNavigate, user, currentPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const initialFilters = getListingFiltersFromPath(currentPath);
  const [services, setServices] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const serviceRequestController = useRef(null);
  const [page, setPage] = useState(() => readServicePage(currentPath));
  const [searchInput, setSearchInput] = useState(initialFilters.search);
  const [search, setSearch] = useState(initialFilters.search);
  const [category, setCategory] = useState(initialFilters.category);
  const [sort, setSort] = useState(() => readServiceSort(currentPath));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [categoryRetry, setCategoryRetry] = useState(0);
  const [requestService, setRequestService] = useState(null);
  const lastRoutePath = useRef(currentPath);

  useEffect(() => {
    if (lastRoutePath.current === currentPath) return;
    lastRoutePath.current = currentPath;
    const nextPage = readServicePage(currentPath);
    const nextFilters = getListingFiltersFromPath(currentPath);
    const nextSort = readServiceSort(currentPath);
    setPage(nextPage);
    setSearchInput(nextFilters.search);
    setSearch(nextFilters.search);
    setCategory(nextFilters.category);
    setSort(nextSort);
    void loadServices(nextPage, nextFilters.search, nextFilters.category, nextSort);
  }, [currentPath]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadCategories() {
      setCategoryError('');
      try {
        const response = await api('/platform/categories?scope=services', { signal: controller.signal });
        if (!controller.signal.aborted) setCategories(Array.isArray(response.data) ? response.data : []);
      } catch (issue) {
        if (issue.name !== 'AbortError' && !controller.signal.aborted) {
          setCategories([]);
          setCategoryError(issue.message || 'Service categories could not be loaded.');
        }
      }
    }
    loadCategories();
    return () => controller.abort();
  }, [categoryRetry]);

  async function loadServices(nextPage = 1, nextSearch = search, nextCategory = category, nextSort = sort) {
    serviceRequestController.current?.abort();
    const controller = new AbortController();
    serviceRequestController.current = controller;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: '12', sort: nextSort });
      if (nextSearch.trim()) params.set('search', nextSearch.trim());
      if (nextCategory) params.set('category', nextCategory);
      const response = await api(`/platform/services?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setServices(Array.isArray(response.data) ? response.data : []);
      setPagination(response.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (issue) {
      if (!controller.signal.aborted) {
        setServices([]);
        setError(issue.message || 'Unable to load services.');
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void loadServices(page, search, category, sort);
    return () => serviceRequestController.current?.abort();
  }, []);

  const navigateToPage = (nextPage) => {
    const path = serviceListingPath(nextPage, search, category, sort);
    setPage(nextPage);
    if (path === currentPath) void loadServices(nextPage);
    else onNavigate(path);
  };
  const updateServiceFilters = (nextSearch, nextCategory, nextSort = sort) => {
    const path = serviceListingPath(1, nextSearch, nextCategory, nextSort);
    setSearch(nextSearch);
    setCategory(nextCategory);
    setSort(nextSort);
    setPage(1);
    if (path === currentPath) void loadServices(1, nextSearch, nextCategory, nextSort);
    else onNavigate(path);
  };
  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{t('servicesEyebrow')}</p><h2>{t('servicesHeading')}</h2></div></div>
    {categoryError && <div className="alert error" role="alert">{categoryError}<button type="button" className="button secondary small" onClick={() => setCategoryRetry((value) => value + 1)}>{t('retry')}</button></div>}
    <form className="panel service-listing-filters" role="search" onSubmit={(event) => {
      event.preventDefault();
      updateServiceFilters(searchInput.trim(), category);
    }}>
      <label className="field"><span>Search services</span><input type="search" maxLength="120" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search services, vendors, or descriptions" /></label>
      <label className="field"><span>Category</span><select value={category} onChange={(event) => updateServiceFilters(searchInput.trim(), event.target.value)}><option value="">All categories</option>{categories.map((item) => <option value={item.slug || item.name} key={item.id}>{item.name}</option>)}</select></label>
      <label className="field"><span>{t('publicSortServices')}</span><select value={sort} onChange={(event) => updateServiceFilters(searchInput.trim(), category, event.target.value)}>
        <option value="recommended">{t('recommended')}</option>
        <option value="highest-rated">{t('highestRated')}</option>
        <option value="most-reviewed">{t('mostReviewed')}</option>
        <option value="popular">{t('nav.discover.popularServices')}</option>
        <option value="newest">{t('publicRecentlyAdded')}</option>
        <option value="price-low">{t('priceLowHigh')}</option>
        <option value="price-high">{t('priceHighLow')}</option>
        <option value="alphabetical">{t('alphabetical')}</option>
      </select></label>
      <button className="button" type="submit" disabled={loading}>{t('search')}</button>
    </form>
    {!loading && !error && <p role="status">{pagination.total ?? services.length} {t('publicServicesFound')}</p>}
    {loading ? <div className="content-stack" role="status" aria-label={t('loadingServices')}><div className="loading"><span className="spinner"/>{t('loadingServices')}</div><div className="card-grid">{Array.from({ length: 6 }, (_, index) => <article className="info-card service-card-skeleton" key={index} aria-hidden="true"><div className="public-service-image vendor-skeleton-shimmer" /><div className="vendor-skeleton-line short vendor-skeleton-shimmer" /><div className="vendor-skeleton-line vendor-skeleton-shimmer" /><div className="vendor-skeleton-line long vendor-skeleton-shimmer" /></article>)}</div></div>
      : error ? <div className="alert error" role="alert">{error}<button type="button" className="button secondary small" onClick={() => loadServices(pagination.page || page)}>{t('retry')}</button></div>
        : services.length ? <>
          <div className="card-grid">{services.map((service) => <article key={service.id} className="info-card">
            <ProviderMedia className="public-service-image" src={service.images?.[0]?.url} alt={service.images?.[0]?.name || service.title || t('publicServiceImageUnavailable')} />
            {service.category && <p className="eyebrow">{service.category}</p>}<h3>{service.title}</h3><p>{service.description || ''}</p>
            <p>{[service.vendorName, service.city].filter(Boolean).join(' · ')}</p>
            <div className="pricing-row compact-row"><strong>{service.price !== null && service.price !== undefined ? `${service.currency} ${Number(service.price).toLocaleString()}` : t('requestQuote')}</strong>{service.reviewCount > 0 && <span>{Number(service.rating).toFixed(1)}★ ({service.reviewCount})</span>}</div>
            {service.available && <p className="vendor-availability-status">{t('publicAvailableNow')}</p>}
            <div className="card-actions"><button className="button secondary small" type="button" onClick={() => onNavigate(`/services/${service.id}`)}>{t('publicViewServiceDetails')}</button><button className="button small" type="button" onClick={() => setRequestService(service)}>{t('publicBookService')}</button></div>
          </article>)}</div>
          <div className="pagination-row" aria-label={t('publicServicePages')}><button className="button secondary small" type="button" disabled={(pagination.page || 1) <= 1 || loading} onClick={() => navigateToPage((pagination.page || 1) - 1)}>{t('previous')}</button><span>{t('page')} {pagination.page || 1} {t('of')} {pagination.totalPages || 1}</span><button className="button secondary small" type="button" disabled={(pagination.page || 1) >= (pagination.totalPages || 1) || loading} onClick={() => navigateToPage((pagination.page || 1) + 1)}>{t('next')}</button></div>
        </> : <EmptyState title={t('noServicesMatch')} message={t('emptyMessage')} />}
  </div>{requestService && <QuoteRequestModal service={requestService} user={user} onNavigate={onNavigate} onClose={() => setRequestService(null)} title={t('publicBookService')}/>}</main>;
}

function CategoriesPage({ onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadCategories() {
      setLoading(true);
      setError('');
      try {
        const response = await api('/platform/events/categories');
        if (active) setCategories(Array.isArray(response.data) ? response.data : []);
      } catch (issue) {
        if (active) {
          setCategories([]);
          setError(issue.message || t('categoriesLoadError'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadCategories();
    return () => { active = false; };
  }, [reloadKey]);

  const visibleCategories = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return categories
      .filter((category) => `${category.name || ''} ${category.description || ''}`.toLocaleLowerCase().includes(query))
      .sort((left, right) => String(left.name || '').localeCompare(String(right.name || '')));
  }, [categories, search]);
  const categoryIcons = {
    wedding: Heart,
    birthday: Cake,
    graduation: GraduationCap,
    conference: CalendarDays,
    'corporate events': Building2,
    'concerts & music': Music2,
    festivals: PartyPopper,
    'religious events': Church,
    'cultural events': Palette,
    'workshops & training': BookOpen,
    'sports events': Trophy,
    exhibitions: Image,
  };

  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{t('categoriesEyebrow')}</p><h2>{t('eventCategoriesHeading')}</h2></div></div>
    <div className="panel" style={{ padding: '18px 20px' }}><div className="category-search-toolbar">
      <div className="search-box"><Search size={16}/><input aria-label={t('searchCategories')} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('searchCategories')} /></div>
      <button type="button" className="button secondary small" onClick={() => setSearch('')}>{t('clear')}</button>
    </div></div>
    {error && <div className="alert error" role="alert">{translateText(error, language)}<button type="button" className="button secondary small" onClick={() => setReloadKey((value) => value + 1)}>{t('retry')}</button></div>}
    {loading ? <div className="card-grid soft-grid" role="status" aria-label={t('loadingCategories')}>
      {Array.from({ length: 6 }, (_, index) => <article key={index} className="info-card category-discovery-skeleton" aria-hidden="true"><div className="vendor-skeleton-line short vendor-skeleton-shimmer"/><div className="vendor-skeleton-line vendor-skeleton-shimmer"/><div className="vendor-skeleton-line long vendor-skeleton-shimmer"/></article>)}
    </div> : error ? null : visibleCategories.length ? <div className="card-grid soft-grid">
      {visibleCategories.map((category) => {
        const CategoryIcon = categoryIcons[String(category.name || '').toLocaleLowerCase()] || Tags;
        const categoryPath = `/events?category=${encodeURIComponent(category.slug || category.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))}`;
        const eventCount = Number(category.total || 0);
        return <article key={category.id} className="info-card event-category-card">
          {category.image
            ? <img src={resolveApiAssetUrl(category.image)} alt="" loading="lazy" className="category-card-image" />
            : <div className="event-category-icon" aria-hidden="true"><CategoryIcon size={28}/></div>}
          <h3>{category.name}</h3>
          <p>{category.description || t('exploreEvents')}</p>
          <p className="event-category-count">{eventCount.toLocaleString(language === 'am' ? 'am-ET' : 'en-US')} {t('eventsLabel')}</p>
          {eventCount === 0 && <p className="muted">{t('noPublishedEventsForCategory')}</p>}
          <button className="button" type="button" onClick={() => onNavigate(categoryPath)}>{t('browseEvents')}</button>
        </article>;
      })}
    </div> : <EmptyState title={t('noCategoriesFound')} message={t('noCategoriesMatch')} />}
  </div></main>;
}

function CategoryDetailPage({ slug, onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [category, setCategory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    async function loadCategoryDetail() {
      setLoading(true);
      setError('');
      try {
        const response = await api(`/platform/categories/${encodeURIComponent(slug)}`);
        if (active) setCategory(response.data || null);
      } catch (issue) {
        if (active) {
          setCategory(null);
          setError(issue.message || 'Category not found.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    if (slug) loadCategoryDetail();
    return () => { active = false; };
  }, [slug]);

  if (loading) return <main className="page-shell"><div className="content-stack"><div className="loading"><span className="spinner" />{t('loadingCategories')}</div></div></main>;
  if (error) return <main className="page-shell"><div className="content-stack"><div className="empty panel"><strong>{t('categoryUnavailable')}</strong><span>{translateText(error, language)}</span><button className="button secondary small" type="button" onClick={() => onNavigate('/categories')}>{t('backToCategories')}</button></div></div></main>;
  if (!category) return <main className="page-shell"><div className="content-stack"><EmptyState title={t('categoryNotFound')} message={t('categoryNotPublic')} /></div></main>;

  const query = search.trim().toLowerCase();
  const events = (category.events || []).filter((item) => `${item.title} ${item.description} ${item.location}`.toLowerCase().includes(query));
  const vendors = (category.vendors || []).filter((item) => `${item.business_name} ${item.category} ${item.city} ${item.description}`.toLowerCase().includes(query));
  const services = (category.services || []).filter((item) => `${item.title} ${item.vendorName} ${item.category} ${item.city} ${item.description}`.toLowerCase().includes(query));

  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">CATEGORY</p><h2>{category.name}</h2></div><button className="button secondary small" type="button" onClick={() => onNavigate('/categories')}>Back to categories</button></div>
    <div className="info-card wide">{category.image ? <img src={resolveApiAssetUrl(category.image)} alt="" className="category-detail-image" /> : <div className="media-placeholder category-detail-image" role="img" aria-label="Category image unavailable" />}<div className="category-detail-copy"><p>{category.description || t('availableServiceCategory')}</p><div className="meta-row compact-row"><span>{category.eventCount || 0} events</span><span>{category.vendorCount || 0} active providers</span><span>{category.serviceCount || 0} available services</span></div><button className="button" type="button" onClick={() => onNavigate(`/vendors?category=${encodeURIComponent(category.slug || category.name)}`)}>{t('viewProviders')}</button></div></div>
    <div className="panel"><label className="field"><span>Search related listings</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search events, vendors, and services"/></label></div>
    <section className="content-stack"><div className="section-header compact-header"><div><p className="eyebrow">EVENTS</p><h3>Related events</h3></div></div>{events.length ? <div className="card-grid">{events.map((event) => <article className="info-card" key={event.id}><h3>{event.title}</h3><p>{event.location || t('locationAvailable')}</p><p>{formatEventDate(event.startDate, language)}</p><button className="button secondary small" type="button" onClick={() => onNavigate(`/events/${event.id}`)}>View event</button></article>)}</div> : <EmptyState title="No related events" message="There are no public events in this category right now."/>}</section>
    <section className="content-stack"><div className="section-header compact-header"><div><p className="eyebrow">VENDORS</p><h3>Relevant providers</h3></div></div>{vendors.length ? <div className="card-grid">{vendors.map((vendor) => <article key={vendor.id} className="vendor-card"><div className="card-image-wrap"><img src={vendor.image || 'https://images.unsplash.com/photo-1556761175-5973dc0f32e7?auto=format&fit=crop&w=900&q=80'} alt={vendor.business_name || vendor.name} loading="lazy" />{vendor.verified && <span className="verify-badge">Verified</span>}</div><div className="card-body"><div className="meta-row"><span>{vendor.category || 'Event services'}</span>{vendor.reviewCount > 0 && <span>★ {Number(vendor.rating).toFixed(1)}</span>}</div><h3>{vendor.business_name || vendor.name}</h3><p>{vendor.description || vendor.city || t('locationAvailable')}</p><div className="pricing-row"><strong>{vendor.priceFrom ? `ETB ${Number(vendor.priceFrom).toLocaleString()}` : t('requestQuote')}</strong><span>{vendor.reviewCount || 0} reviews</span></div><button className="button secondary small" type="button" onClick={() => onNavigate(`/vendors/${vendor.id}`)}>{t('viewProfile')}</button></div></article>)}</div> : <EmptyState title="No providers currently available" message="This category has no eligible vendors right now." />}</section>
    <section className="content-stack"><div className="section-header compact-header"><div><p className="eyebrow">SERVICES</p><h3>Available services</h3></div></div>{services.length ? <div className="card-grid">{services.map((service) => <article key={service.id} className="info-card"><h3>{service.title}</h3><p>{service.vendorName} · {service.city}</p><div className="pricing-row compact-row"><strong>{service.price ? `ETB ${Number(service.price).toLocaleString()}` : t('requestQuote')}</strong>{service.reviewCount > 0 && <span>{Number(service.rating).toFixed(1)}★</span>}</div><p>{service.description}</p><button className="button secondary small" type="button" onClick={() => onNavigate(`/services/${service.id}`)}>View details</button></article>)}</div> : <EmptyState title="No services listed" message="This category does not currently have published services available." />}</section>
  </div></main>;
}

function AboutPage({ onNavigate, currentPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const aboutPagePath = String(currentPath || '').split('?')[0];
  const pageKey = aboutPagePath.slice('/about/'.length);
  const [aboutData, setAboutData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [openFaq, setOpenFaq] = useState(null);
  const faqs = [
    ['aboutFaqQuestionEventHub', 'aboutFaqAnswerEventHub'],
    ['aboutFaqQuestionBook', 'aboutFaqAnswerBook'],
    ['aboutFaqQuestionProviders', 'aboutFaqAnswerProviders'],
    ['aboutFaqQuestionRegisterProvider', 'aboutFaqAnswerRegisterProvider'],
    ['aboutFaqQuestionPublishService', 'aboutFaqAnswerPublishService'],
    ['aboutFaqQuestionManageBookings', 'aboutFaqAnswerManageBookings'],
    ['aboutFaqQuestionSupport', 'aboutFaqAnswerSupport'],
    ['aboutFaqQuestionPassword', 'aboutFaqAnswerPassword'],
  ];

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadAboutPage() {
      try {
        setLoading(true);
        const response = await api('/about', { signal: controller.signal, timeout: 10_000 });
        if (active) {
          setAboutData(response?.data || null);
          setError('');
        }
      } catch (issue) {
        if (issue.name !== 'AbortError') {
          console.error('About page content could not be loaded:', issue);
        }
        if (active) {
          setError(t('aboutLoadError'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadAboutPage();
    return () => {
      active = false;
      controller.abort();
    };
  }, [language, reloadKey]);

  useEffect(() => {
    window.scrollTo(0, 0);
    setOpenFaq(null);
  }, [aboutPagePath]);

  useEffect(() => {
    const section = new URLSearchParams(String(currentPath || '').split('?')[1] || '').get('section');
    if (aboutPagePath !== '/about/mission-vision' || !['mission', 'vision'].includes(section) || loading) return undefined;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`about-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [aboutPagePath, currentPath, loading]);

  const missionObjectives = ['aboutMissionObjective1', 'aboutMissionObjective2', 'aboutMissionObjective3', 'aboutMissionObjective4', 'aboutMissionObjective5', 'aboutMissionObjective6'];
  const visionPriorities = ['aboutVisionPriority1', 'aboutVisionPriority2', 'aboutVisionPriority3', 'aboutVisionPriority4', 'aboutVisionPriority5', 'aboutVisionPriority6'];
  const coreValues = [
    { title: 'aboutValueTrustTitle', description: 'aboutValueTrustCopy', icon: ShieldCheck },
    { title: 'aboutValueTransparencyTitle', description: 'aboutValueTransparencyCopy', icon: Eye },
    { title: 'aboutValueInnovationTitle', description: 'aboutValueInnovationCopy', icon: Sparkles },
    { title: 'aboutValueSatisfactionTitle', description: 'aboutValueSatisfactionCopy', icon: Heart },
    { title: 'aboutValueConvenienceTitle', description: 'aboutValueConvenienceCopy', icon: Clock3 },
    { title: 'aboutValueProfessionalismTitle', description: 'aboutValueProfessionalismCopy', icon: BriefcaseBusiness },
    { title: 'aboutValueReliabilityTitle', description: 'aboutValueReliabilityCopy', icon: Check },
  ];
  const workSteps = [
    { title: 'aboutJourneyAccountTitle', description: 'aboutJourneyAccountCopy', icon: UserPlus },
    { title: 'aboutJourneyExploreTitle', description: 'aboutJourneyExploreCopy', icon: Search },
    { title: 'aboutJourneyFindTitle', description: 'aboutJourneyFindCopy', icon: Store },
    { title: 'aboutJourneyReviewTitle', description: 'aboutJourneyReviewCopy', icon: Eye },
    { title: 'aboutJourneyRequestTitle', description: 'aboutJourneyRequestCopy', icon: ClipboardList },
    { title: 'aboutJourneyCommunicateTitle', description: 'aboutJourneyCommunicateCopy', icon: MessageSquareWarning },
    { title: 'aboutJourneyPaymentTitle', description: 'aboutJourneyPaymentCopy', icon: CreditCard },
    { title: 'aboutJourneyTrackTitle', description: 'aboutJourneyTrackCopy', icon: LayoutDashboard },
  ];
  const coreServices = [
    { title: 'aboutServiceEventManagementTitle', description: 'aboutServiceEventManagementCopy', icon: CalendarDays },
      { title: 'aboutServiceVendorDiscoveryTitle', description: 'aboutServiceVendorDiscoveryCopy', icon: Search },
      { title: 'aboutServiceVendorBookingTitle', description: 'aboutServiceVendorBookingCopy', icon: ClipboardList },
    { title: 'aboutServiceEventRegistrationTitle', description: 'aboutServiceEventRegistrationCopy', icon: UserPlus },
    { title: 'aboutServicePaymentsTitle', description: 'aboutServicePaymentsCopy', icon: CreditCard },
    { title: 'aboutServiceNotificationsTitle', description: 'aboutServiceNotificationsCopy', icon: Bell },
    { title: 'aboutServiceDashboardTitle', description: 'aboutServiceDashboardCopy', icon: LayoutDashboard },
  ];
  const platformFeatures = [
    { title: 'aboutFeatureDiscoveryTitle', description: 'aboutFeatureDiscoveryCopy', icon: Search },
    { title: 'aboutFeatureMarketplaceTitle', description: 'aboutFeatureMarketplaceCopy', icon: Store },
    { title: 'aboutFeatureRequestsTitle', description: 'aboutFeatureRequestsCopy', icon: ClipboardList },
    { title: 'aboutFeatureSupportTitle', description: 'aboutFeatureSupportCopy', icon: LifeBuoy },
    { title: 'aboutFeatureComparisonTitle', description: 'aboutFeatureComparisonCopy', icon: Eye },
    { title: 'aboutFeatureDashboardsTitle', description: 'aboutFeatureDashboardsCopy', icon: LayoutDashboard },
    { title: 'aboutFeatureResponsiveTitle', description: 'aboutFeatureResponsiveCopy', icon: MonitorSmartphone },
  ];
  const audiences = [
    { title: 'aboutAudienceCustomersTitle', description: 'aboutWorkflowCustomersCopy', action: 'aboutAudienceCustomersAction', destination: '/events', icon: UserRound },
      { title: 'aboutAudienceOrganizersTitle', description: 'aboutWorkflowOrganizersCopy', action: 'aboutAudienceOrganizersAction', destination: '/register', icon: CalendarDays },
  ];
  const partners = Array.isArray(aboutData?.partners) ? aboutData.partners : [];
  const team = Array.isArray(aboutData?.team) ? aboutData.team : [];
  const testimonials = Array.isArray(aboutData?.testimonials) ? aboutData.testimonials : [];
  const configuredContent = aboutData?.language === language ? aboutData : null;
  const displayValues = coreValues.map((value) => ({ ...value, title: t(value.title), description: t(value.description) }));

  return <main className="page-shell about-shell"><div className="content-stack about-page">
    {loading && <div className="content-stack" role="status" aria-label={t('loadingAbout')}>
      <div className="about-loading-skeleton"/><div className="about-loading-skeleton"/><div className="about-loading-skeleton"/>
    </div>}
    {error && <div className="about-load-error" role="alert"><span>{error}</span><button type="button" className="button secondary small" onClick={() => setReloadKey((key) => key + 1)}>{t('retry')}</button></div>}

    {pageKey === '' && <>
    <section className="about-hero">
      <div className="about-hero-copy">
        <p className="about-eyebrow">{t('aboutPageEyebrow')}</p>
        <h1>{t('aboutPageTitle')}</h1>
        <p>{t('aboutPageIntro')}</p>
      </div>
      <div className="about-hero-visual">
        <img src={aboutHeroImage} alt={t('aboutHeroImageAlt')}/>
        <div className="about-hero-image-caption"><CalendarDays size={18} aria-hidden="true"/><span>{t('aboutHeroImageCaption')}</span></div>
      </div>
    </section>

    <section className="about-purpose-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutPurposeEyebrow')}</p><h2>{t('aboutPurposeHeading')}</h2></div>
      <div className="about-purpose-grid">
        <article className="about-purpose-card">
          <div className="about-purpose-icon"><Target size={23} aria-hidden="true"/></div>
          <h3>{t('aboutMissionTitle')}</h3>
          <p>{t('aboutMissionCopy')}</p>
          <h4>{t('aboutMissionObjectives')}</h4>
          <ul>{missionObjectives.map((key) => <li key={key}><Check size={15} aria-hidden="true"/><span>{t(key)}</span></li>)}</ul>
        </article>
        <article className="about-purpose-card">
          <div className="about-purpose-icon"><Compass size={23} aria-hidden="true"/></div>
          <h3>{t('aboutVisionTitle')}</h3>
          <p>{t('aboutVisionCopy')}</p>
        </article>
      </div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutServicesEyebrow')}</p><h2>{t('aboutServicesTitle')}</h2></div>
      <div className="about-feature-grid">{coreServices.map(({ title, description, icon: Icon }) => <article className="about-feature-card" key={title}>
        <span className="about-feature-icon"><Icon size={20} aria-hidden="true"/></span><div><h3>{t(title)}</h3><p>{t(description)}</p></div>
      </article>)}</div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutAudienceEyebrow')}</p><h2>{t('aboutAudienceTitle')}</h2></div>
      <div className="about-audience-grid">{audiences.map(({ title, description, action, destination, icon: Icon }) => <article className="about-audience-card" key={title}>
        <div className="about-card-icon"><Icon size={21} aria-hidden="true"/></div><h3>{t(title)}</h3><p>{t(description)}</p><button className="about-text-link" type="button" onClick={() => onNavigate(destination)}>{t(action)}<ArrowRight size={15} aria-hidden="true"/></button>
      </article>)}</div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutWhyEyebrow')}</p><h2>{t('aboutWhyTitle')}</h2></div>
      <div className="about-feature-grid">{platformFeatures.map(({ title, description, icon: Icon }) => <article className="about-feature-card" key={title}>
        <span className="about-feature-icon"><Icon size={20} aria-hidden="true"/></span><div><h3>{t(title)}</h3><p>{t(description)}</p></div>
      </article>)}</div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutValuesEyebrow')}</p><h2>{t('aboutValuesTitle')}</h2></div>
      <div className="about-value-grid">{displayValues.map(({ title, description, icon: Icon }) => <article className="about-value-card" key={title}>
        <div className="about-card-icon"><Icon size={21} aria-hidden="true"/></div><h3>{title}</h3><p>{description}</p>
      </article>)}</div>
    </section>

    <section className="about-join-section">
      <div>
        <p>{t('aboutJoinEyebrow')}</p>
        <h2>{t('aboutJoinTitle')}</h2>
        <span>{t('aboutJoinCopy')}</span>
      </div>
      <button type="button" className="about-join-button" onClick={() => onNavigate('/register')}>
        {t('aboutCreateAccount')}<ArrowRight size={17} aria-hidden="true"/>
      </button>
    </section>
    </>}

    {pageKey === 'mission-vision' && <>
    <section className="about-purpose-section">
      <div className="about-section-heading"><h2>{t('aboutPurposeHeading')}</h2></div>
      <div className="about-purpose-grid">
        <article className="about-purpose-card" id="about-mission">
          <div className="about-purpose-icon"><Target size={23} aria-hidden="true"/></div>
          <h3>{t('aboutMissionTitle')}</h3>
          <p>{configuredContent?.mission || t('aboutMissionCopy')}</p>
          <h4>{t('aboutMissionObjectives')}</h4>
          <ul>{missionObjectives.map((key) => <li key={key}><Check size={15} aria-hidden="true"/><span>{t(key)}</span></li>)}</ul>
        </article>
        <article className="about-purpose-card" id="about-vision">
          <div className="about-purpose-icon"><Compass size={23} aria-hidden="true"/></div>
          <h3>{t('aboutVisionTitle')}</h3>
          <p>{configuredContent?.vision || t('aboutVisionCopy')}</p>
          <h4>{t('aboutVisionPriorities')}</h4>
          <ul>{visionPriorities.map((key) => <li key={key}><Check size={15} aria-hidden="true"/><span>{t(key)}</span></li>)}</ul>
        </article>
      </div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><h2>{t('aboutValuesTitle')}</h2></div>
      <div className="about-value-grid">{displayValues.map(({ title, description, icon: Icon }) => <article className="about-value-card" key={title}>
        <div className="about-card-icon"><Icon size={21} aria-hidden="true"/></div><h3>{title}</h3><p>{description}</p>
      </article>)}</div>
    </section>
    </>}

    {pageKey === 'how-it-works' && <section className="about-content-section">
      <div className="about-section-heading"><h2>{t('aboutProcessTitle')}</h2></div>
      <div className="about-step-grid">{workSteps.map(({ title, description, icon: Icon }, index) => <article className="about-step-card" key={title}>
        <div className="about-step-top"><span className="about-step-number">{String(index + 1).padStart(2, '0')}</span><Icon size={22} aria-hidden="true"/></div><h3>{t(title)}</h3><p>{t(description)}</p>
      </article>)}</div>
    </section>}

    {pageKey === 'why-choose' && <>
    <section className="about-content-section">
      <div className="about-section-heading"><h2>{t('aboutWhyTitle')}</h2></div>
      <div className="about-feature-grid">{platformFeatures.map(({ title, description, icon: Icon }) => <article className="about-feature-card" key={title}>
        <Icon size={20} aria-hidden="true"/><div><h3>{t(title)}</h3><p>{t(description)}</p></div>
      </article>)}</div>
    </section>

    <section className="about-content-section">
      <div className="about-section-heading"><h2>{t('aboutAudienceTitle')}</h2></div>
      <div className="about-audience-grid">{audiences.map(({ title, description, action, destination, icon: Icon }) => <article className="about-audience-card" key={title}>
        <div className="about-card-icon"><Icon size={21} aria-hidden="true"/></div><h3>{t(title)}</h3><p>{t(description)}</p><button className="about-text-link" type="button" onClick={() => onNavigate(destination)}>{t(action)}<ArrowRight size={15} aria-hidden="true"/></button>
      </article>)}</div>
    </section>
    </>}

    {pageKey === 'team' && <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutTeamEyebrow')}</p><h2>{t('aboutTeamTitle')}</h2><p>{t('aboutTeamIntro')}</p></div>
      {loading ? <div className="about-empty-state" role="status">{t('loadingAbout')}</div> : team.length ? <div className="about-people-grid">{team.map((member) => <article className="about-person-card" key={member.id}>
        {member.imageUrl && <img src={resolveApiAssetUrl(member.imageUrl)} alt="" loading="lazy"/>}
        <h3>{member.name}</h3><p>{member.role}</p>
      </article>)}</div> : <div className="about-empty-state" role={error ? 'alert' : 'status'}>{error ? t('aboutSectionUnavailable') : t('aboutTeamEmpty')}</div>}
    </section>}

    {pageKey === 'partners' && <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutPartnersEyebrow')}</p><h2>{t('aboutPartnersTitle')}</h2><p>{t('aboutPartnersIntro')}</p></div>
      {loading ? <div className="about-empty-state" role="status">{t('loadingAbout')}</div> : partners.length ? <div className="about-partner-grid">{partners.map((partner) => <article className="about-partner-card" key={partner.id}>
        {partner.logoUrl && <img src={resolveApiAssetUrl(partner.logoUrl)} alt="" loading="lazy"/>}
        <div><h3>{partner.name}</h3>{partner.category && <p>{partner.category}</p>}{partner.city && <p>{partner.city}</p>}</div>
      </article>)}</div> : <div className="about-empty-state" role={error ? 'alert' : 'status'}>{error ? t('aboutSectionUnavailable') : t('aboutPartnersEmpty')}</div>}
    </section>}

    {pageKey === 'success-stories' && <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutStoriesEyebrow')}</p><h2>{t('aboutStoriesTitle')}</h2><p>{t('aboutStoriesIntro')}</p></div>
      {error ? <div className="about-empty-state" role="alert">{t('aboutSectionUnavailable')}</div> : loading ? <div className="about-empty-state" role="status">{t('loadingAbout')}</div> : testimonials.length ? <div className="about-testimonial-grid">{testimonials.map((testimonial) => <article className="about-testimonial-card" key={testimonial.id}>
        <div className="about-testimonial-rating" aria-label={`${testimonial.rating} / 5`}>{Array.from({ length: testimonial.rating }, (_, index) => <Star size={16} fill="currentColor" key={index} aria-hidden="true"/>)}</div>
        <blockquote>{testimonial.quote}</blockquote>
        <p>{t('aboutTestimonialCustomer')}{testimonial.vendorName ? ` · ${testimonial.vendorName}` : ''}</p>
      </article>)}</div> : <div className="about-empty-state" role="status">{t('aboutStoriesEmpty')}</div>}
    </section>}

    {pageKey === 'faqs' && <section className="about-content-section">
      <div className="about-section-heading"><p className="about-eyebrow">{t('aboutFaqEyebrow')}</p><h2>{t('aboutFaqTitle')}</h2><p>{t('aboutFaqIntro')}</p></div>
      <div className="about-faq-list">{faqs.map(([question, answer], index) => <article className={`about-faq-item ${openFaq === index ? 'is-open' : ''}`} key={question}>
        <h3><button type="button" id={`about-faq-question-${index}`} aria-expanded={openFaq === index} aria-controls={`about-faq-answer-${index}`}
          onClick={() => setOpenFaq((current) => current === index ? null : index)}>{t(question)}<ChevronDown size={18} aria-hidden="true"/></button></h3>
        <div id={`about-faq-answer-${index}`} role="region" aria-labelledby={`about-faq-question-${index}`} hidden={openFaq !== index}><p>{t(answer)}</p></div>
      </article>)}</div>
    </section>}

  </div></main>;
}

function ContactPage({ currentPath, canManageOfficeLocation = false, onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const emptyForm = {
    full_name: '',
    email: '',
    phone: '',
    message: '',
  };
  const [page, setPage] = useState({ contact: {} });
  const [officeLocation, setOfficeLocation] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState('');
  const [successReference, setSuccessReference] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [emailDeliveryWarning, setEmailDeliveryWarning] = useState('');
  const [fullMapOpen, setFullMapOpen] = useState(false);
  const [directionsRoute, setDirectionsRoute] = useState(null);
  const submitLock = useRef(false);
  const officeLocationConfigured = isValidOfficeCoordinates(officeLocation);
  const handleDirectionsRouteChange = useCallback((route) => setDirectionsRoute(route), []);

  useEffect(() => {
    let active = true;
    setLoading(true);

    async function loadContactPage() {
      try {
        const response = await api('/contact');
        if (active) {
          const data = response?.data || { contact: {} };
          const contact = data.contact || {};
          const location = {
            office_name: contact.officeName || '',
            street_address: contact.address || '',
            latitude: contact.officeLatitude,
            longitude: contact.officeLongitude,
            directions_url: contact.officeDirectionsUrl || '',
          };
          setPage(data);
          setOfficeLocation(isValidOfficeCoordinates(location) ? location : null);
          setLoadError('');
        }
      } catch {
        if (active) {
          setOfficeLocation(null);
          setLoadError(t('contactLoadError'));
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadContactPage();
    return () => { active = false; };
  }, [language, reloadKey]);

  useEffect(() => {
    if (!fullMapOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setFullMapOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [fullMapOpen]);

  useEffect(() => {
    const interval = window.setInterval(() => setReloadKey((value) => value + 1), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const section = new URLSearchParams(String(currentPath || '').split('?')[1] || '').get('section');
    const targetId = section === 'message' ? 'contact-message-form'
      : ['information', 'support'].includes(section) ? 'contact-information-section' : '';
    if (!targetId || loading) return undefined;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentPath, loading]);

  function updateValue(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: '' }));
    setSubmitError('');
    setSuccess('');
    setSuccessReference('');
    setEmailDeliveryWarning('');
  }

  async function submitContact(event) {
    event.preventDefault();
    if (submitLock.current) return;

    const { normalized, errors: validationErrors } = validateContactForm(form, language);
    if (Object.keys(validationErrors).length) {
      setErrors(validationErrors);
      return;
    }

    submitLock.current = true;
    setSubmitting(true);
    setSubmitError('');
    setSuccess('');
    setSuccessReference('');
    setEmailDeliveryWarning('');
    setErrors({});

    try {
      const response = await apiClient.post('/contact', normalized);
      const reference = getContactSubmissionReference(response);
      if (!reference) throw new Error(t('contactSubmitError'));
      setSuccessReference(reference);
      const emailStatus = getContactSubmissionEmailStatus(response);
      if (emailStatus === 'sent') {
        setSuccess(t('contactSuccessMessage'));
        setEmailDeliveryWarning('');
      } else if (emailStatus === 'not_configured') {
        setSuccess(t('contactMessageSaved'));
        setEmailDeliveryWarning(t('contactEmailNotConfiguredWarning'));
      } else if (emailStatus === 'no_recipients') {
        setSuccess(t('contactMessageSaved'));
        setEmailDeliveryWarning(t('contactEmailNoRecipientsWarning'));
      } else {
        setSuccess(t('contactMessageSaved'));
        setEmailDeliveryWarning(t('contactEmailDeliveryWarning'));
      }
      setForm({ ...emptyForm });
    } catch (issue) {
      const serverFieldErrors = getContactSubmissionFieldErrors(issue.details);
      if (Object.keys(serverFieldErrors).length) setErrors(serverFieldErrors);
      if (issue.status >= 500) {
        setSubmitError(t('contactSubmitError'));
      } else if (issue.status === 400 && Object.keys(serverFieldErrors).length) {
        setSubmitError(t('contactFixHighlightedFields'));
      } else {
        setSubmitError(issue.message || t('contactSubmitError'));
      }
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  const contactInfo = buildContactInfo(page.contact || {});
  const phoneLink = contactInfo.phone.replace(/[^\d+]/g, '');
  const mapsLinks = officeLocationConfigured
    ? getGoogleMapsLinks(officeLocation)
    : { view: '', directions: '' };
  const officeName = officeLocationConfigured ? (officeLocation?.office_name || t('eventhubOfficeName')) : '';
  const officeAddress = officeLocationConfigured ? formatOfficeAddress(officeLocation) : '';

  if (loading) {
    return <main className="contact-page" aria-busy="true"><div className="contact-shell"><div className="contact-loading" role="status"><span className="spinner" />{t('loadingContactInfo')}</div></div></main>;
  }

  return <main className="contact-page">
    <div className="contact-shell">
      <header className="contact-hero">
        <div className="contact-hero-copy">
          <h1>{t('contactEventHubTitle')}</h1>
        </div>
        <div className="contact-hero-art" aria-hidden="true">
          <span className="contact-hero-orbit contact-hero-orbit-one" />
          <span className="contact-hero-orbit contact-hero-orbit-two" />
          <MapPin size={72} strokeWidth={1.4} />
        </div>
      </header>

      {loadError && <div className="contact-inline-alert contact-inline-alert-error" role="alert">
        <span>{loadError}</span>
        <button type="button" className="button secondary small" onClick={() => setReloadKey((value) => value + 1)}>{t('retry')}</button>
      </div>}

      <section className="contact-panel contact-location-panel" aria-labelledby="office-location-heading">
        <div className="contact-panel-head">
          <div>
            <p className="contact-panel-kicker">{t('contactOfficeLocationHeading')}</p>
            <h2 id="office-location-heading">{t('eventhubOffice')}</h2>
          </div>
          {officeLocationConfigured && <span className="contact-status-chip is-configured">{t('locationConfigured')}</span>}
        </div>

        <div className="contact-map-shell">
          <GoogleOfficeMap
            location={officeLocation}
            route={directionsRoute}
            searchEnabled
            onViewFullMap={officeLocationConfigured ? () => setFullMapOpen(true) : undefined}
            viewFullMapLabel={<><Maximize2 size={16} aria-hidden="true" />{t('viewFullMap')}</>}
          />
        </div>
        {officeLocationConfigured && (officeName || officeAddress) && <div className="contact-location-office-bar">
          <span className="contact-location-office-icon"><Building2 size={22} aria-hidden="true" /></span>
          <div className="contact-location-office-copy">
            <div className="contact-location-office-title-row">
              <span className="contact-location-group-label">{t('eventhubOffice')}</span>
            </div>
            <h2>{officeName}</h2>
            {officeAddress && <p>{officeAddress}</p>}
            {canManageOfficeLocation && <p className="contact-location-admin-link">
              <a href={`${adminPathForSlug('settings')}#office-location`}>
                <Settings size={15} aria-hidden="true" />{t('configureOfficeLocation')}
              </a>
            </p>}
          </div>
          {mapsLinks.directions && <div className="contact-location-office-actions">
            <a className="contact-location-directions-button" href={mapsLinks.directions} target="_blank" rel="noopener noreferrer">
              <Compass size={16} aria-hidden="true" />{t('getDirections')}
            </a>
          </div>}
        </div>}
        {!officeLocationConfigured && canManageOfficeLocation && <p className="contact-location-admin-link">
          <a href={`${adminPathForSlug('settings')}#office-location`}>
            <Settings size={15} aria-hidden="true" />{t('configureOfficeLocation')}
          </a>
        </p>}
        {officeLocationConfigured && <OfficeDirections
              officeLocation={officeLocation}
              route={directionsRoute}
              onRouteChange={handleDirectionsRouteChange}
            />}
      </section>

      <div className="contact-grid">
        <section className="contact-panel contact-details-panel" id="contact-information-section" aria-labelledby="contact-details-title">
          <div className="contact-panel-head">
            <div>
              <p className="contact-panel-kicker">{t('contactInformation')}</p>
              <h2 id="contact-details-title">{t('contactDetails')}</h2>
            </div>
          </div>

          <div className="contact-details-body">
            <dl className="contact-detail-list">
              {contactInfo.email && <div className="contact-detail-item">
                <dt><span className="contact-detail-icon"><Mail size={18} aria-hidden="true" /></span>{t('emailAddress')}</dt>
                <dd><a href={`mailto:${contactInfo.email}`}>{contactInfo.email}</a></dd>
              </div>}
              {contactInfo.phone && <div className="contact-detail-item">
                <dt><span className="contact-detail-icon"><Phone size={18} aria-hidden="true" /></span>{t('contactPhoneNumber')}</dt>
                <dd><a href={`tel:${phoneLink}`}>{contactInfo.phone}</a></dd>
              </div>}
              {contactInfo.address && <div className="contact-detail-item">
                <dt><span className="contact-detail-icon"><MapPin size={18} aria-hidden="true" /></span>{t('contactOfficeAddress')}</dt>
                <dd>{contactInfo.address}</dd>
              </div>}
              {contactInfo.hours && <div className="contact-detail-item">
                <dt><span className="contact-detail-icon"><Clock3 size={18} aria-hidden="true" /></span>{t('topBarWorkingHours')}</dt>
                <dd>{contactInfo.hours}</dd>
              </div>}
            </dl>

            {contactInfo.socials.length > 0 && <div className="contact-socials">
              <p className="contact-socials-title">{t('followUs')}</p>
              <div className="contact-socials-list">
                {contactInfo.socials.map((social) => <a key={`${social.label}-${social.url}`} href={social.url} target="_blank" rel="noopener noreferrer" className="contact-social-link">{social.label}<ExternalLink size={13} aria-hidden="true" /></a>)}
              </div>
            </div>}
          </div>
        </section>

        <section className="contact-panel contact-form-panel" id="contact-message-form" aria-labelledby="contact-form-title">
          <div className="contact-panel-head">
            <div>
              <p className="contact-panel-kicker">{t('sendMessage')}</p>
              <h2 id="contact-form-title">{t('contactFormTitle')}</h2>
              <p className="contact-panel-desc">{t('sendMessageDescription')}</p>
            </div>
          </div>

          {submitError && <div className="contact-inline-alert contact-inline-alert-error" role="alert">{submitError}</div>}
          {success && <div className="contact-inline-alert contact-inline-alert-success" role="status"><span>{success}{successReference ? ` ${t('reference')}: ${successReference}` : ''}</span></div>}
          {emailDeliveryWarning && <div className="contact-inline-alert contact-inline-alert-warning" role="status">{emailDeliveryWarning}</div>}

          <form className="contact-form" onSubmit={submitContact} noValidate>
            <div className="contact-form-grid">
              <label className="contact-field">
                <span>{t('fullName')} <span className="contact-required" aria-hidden="true">*</span></span>
                <input name="full_name" autoComplete="name" maxLength="160" placeholder={t('fullNamePlaceholder')} aria-invalid={Boolean(errors.full_name)} aria-describedby={errors.full_name ? 'contact-name-error' : undefined} value={form.full_name} onChange={(event) => updateValue('full_name', event.target.value)} required />
                {errors.full_name && <small className="contact-field-error" id="contact-name-error">{errors.full_name}</small>}
              </label>
              <label className="contact-field">
                <span>{t('emailAddress')} <span className="contact-required" aria-hidden="true">*</span></span>
                <input name="email" type="email" autoComplete="email" maxLength="254" placeholder={t('emailPlaceholder')} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'contact-email-error' : undefined} value={form.email} onChange={(event) => updateValue('email', event.target.value)} required />
                {errors.email && <small className="contact-field-error" id="contact-email-error">{errors.email}</small>}
              </label>
              <label className="contact-field">
                <span>{t('phoneOptional')}</span>
                <input name="phone" type="tel" autoComplete="tel" maxLength="40" placeholder={t('phonePlaceholder')} aria-invalid={Boolean(errors.phone)} aria-describedby={errors.phone ? 'contact-phone-error' : undefined} value={form.phone} onChange={(event) => updateValue('phone', event.target.value)} />
                {errors.phone && <small className="contact-field-error" id="contact-phone-error">{errors.phone}</small>}
              </label>
            </div>
            <label className="contact-field">
              <span>{t('message')} <span className="contact-required" aria-hidden="true">*</span></span>
              <textarea name="message" rows="6" minLength="20" maxLength="2500" placeholder={t('messagePlaceholder')} aria-invalid={Boolean(errors.message)} aria-describedby={errors.message ? 'contact-message-error' : undefined} value={form.message} onChange={(event) => updateValue('message', event.target.value)} required />
              {errors.message && <small className="contact-field-error" id="contact-message-error">{errors.message}</small>}
            </label>
            <button className="button contact-submit" type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? <><span className="spinner" aria-hidden="true" />{t('sending')}</> : <>{t('sendMessageButton')} <Send size={16} aria-hidden="true" /></>}
            </button>
          </form>
        </section>
      </div>

      {fullMapOpen && officeLocationConfigured && <div className="contact-full-map-overlay" role="dialog" aria-modal="true" aria-label={t('viewFullMap')} onClick={(event) => { if (event.target === event.currentTarget) setFullMapOpen(false); }}>
        <div className="contact-full-map-dialog">
          <div className="contact-full-map-toolbar">
            <div>
              <strong>{officeName}</strong>
              <span>{officeAddress}</span>
            </div>
            <button className="button secondary small" type="button" onClick={() => setFullMapOpen(false)}>{t('closeMap')}</button>
          </div>
          <div className="contact-full-map-canvas">
            <GoogleOfficeMap location={officeLocation} searchEnabled />
          </div>
        </div>
      </div>}
    </div>
  </main>;
}

function AuthHomeLink() {
  const language = useLanguage();
  return <a className="auth-home-link" href="/"><ArrowLeft size={16} aria-hidden="true" /><span>{translate('backToHome', language)}</span></a>;
}

function LoginPage({
  onLogin,
  onOAuthLink,
  onNavigate = navigateBrowserPath,
  showForgotPassword = true,
  administrator = false,
  oauthNotice = '',
  showSocialLogin = true,
}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const queryParams = new URLSearchParams(window.location.search);
  const pendingLink = queryParams.get('oauth') === 'link_required';
  const [callbackError, setCallbackError] = useState(() => {
    if (queryParams.get('oauth') !== 'error') return null;
    return {
      reason: queryParams.get('reason') || '',
      provider: queryParams.get('provider') || '',
    };
  });
  const [callbackErrorDismissed, setCallbackErrorDismissed] = useState(false);
  const [email, setEmail] = useState(() => queryParams.get('email') || '');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [verificationNotice, setVerificationNotice] = useState('');
  const [accountNotFound, setAccountNotFound] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const registrationSucceeded = queryParams.get('registered') === '1';
  const passwordResetSucceeded = queryParams.get('passwordReset') === '1';
  const emailVerificationSucceeded = queryParams.get('emailVerified') === '1';
  const sessionExpired = queryParams.get('sessionExpired') === '1';
  const [loginSuccessful, setLoginSuccessful] = useState(false);
  const [loginRole, setLoginRole] = useState('');
  const [loginContinuation, setLoginContinuation] = useState('');
  const [oauthAvailability, setOAuthAvailability] = useState({
    status: 'loading',
    providers: [],
    disabledProviders: ['google', 'microsoft'],
  });
  const [oauthAvailabilityAttempt, setOAuthAvailabilityAttempt] = useState(0);
  const isPendingApproval = errorCode === 'REGISTRATION_PENDING_APPROVAL';
  const isEmailVerificationRequired = errorCode === 'EMAIL_VERIFICATION_REQUIRED';
  const isAdminAccessDenied = administrator && errorCode === 'ADMIN_ACCESS_DENIED';
  useEffect(() => {
    if (!showSocialLogin) return undefined;
    const controller = new AbortController();
    setOAuthAvailability({
      status: 'loading',
      providers: [],
      disabledProviders: ['google', 'microsoft'],
    });
    api('/platform/oauth/providers', { signal: controller.signal })
      .then((response) => {
        const providers = getConfiguredOAuthProviders(response);
        setOAuthAvailability({
          status: providers.length ? 'available' : 'unconfigured',
          providers,
          disabledProviders: ['google', 'microsoft'].filter((provider) => !providers.includes(provider)),
        });
      })
      .catch((issue) => {
        if (issue?.name === 'AbortError') return;
        const status = issue?.code === 'INVALID_OAUTH_PROVIDER_RESPONSE'
          ? 'invalid'
          : issue?.response ? 'discovery_failed' : 'unreachable';
        setOAuthAvailability({
          status,
          providers: [],
          disabledProviders: ['google', 'microsoft'],
        });
      });
    return () => controller.abort();
  }, [showSocialLogin, oauthAvailabilityAttempt, administrator]);
  async function resendVerificationEmail() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('validEmailRequired'));
      return;
    }
    setBusy(true);
    setError('');
    setVerificationNotice('');
    try {
      await api('/platform/account/verification/resend', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setVerificationNotice(t('emailVerificationResent'));
    } catch (issue) {
      setError(issue.status === 429
        ? t('emailVerificationRateLimited')
        : translateText(issue.message || t('emailVerificationResendError'), language));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!loginSuccessful) return;
    const timeout = setTimeout(() => {
      const targetPath = loginContinuation || dashboardPathForRole(loginRole);
      onNavigate(targetPath);
    }, 3500);
    return () => {
      clearTimeout(timeout);
    };
  }, [loginSuccessful, loginRole, loginContinuation, onNavigate]);
  useEffect(() => {
    if (!callbackError) return;
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.get('oauth') !== 'error') return;
    currentUrl.searchParams.delete('oauth');
    currentUrl.searchParams.delete('reason');
    currentUrl.searchParams.delete('provider');
    window.history.replaceState(
      window.history.state,
      '',
      `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
    );
  }, [callbackError]);
  async function submit(event) {
    event.preventDefault();
    const nextFieldErrors = {};
    if (!email.trim()) nextFieldErrors.email = t('registrationEmailRequired');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextFieldErrors.email = t('validEmailRequired');
    }
    if (!password) nextFieldErrors.password = t('registrationPasswordRequired');
    if (Object.keys(nextFieldErrors).length) {
      setFieldErrors(nextFieldErrors);
      setError('');
      setErrorCode('');
      setAccountNotFound(false);
      return;
    }
    setFieldErrors({});
    setBusy(true);
    setError('');
    setErrorCode('');
    setVerificationNotice('');
    setAccountNotFound(false);
    try {
      if (pendingLink && onOAuthLink) await onOAuthLink(email, password);
      else {
        const result = await onLogin(email, password, rememberMe);
        if (result && result.user && !result.redirected) {
          setLoginSuccessful(true);
          setLoginRole(result.role);
          setLoginContinuation(result.continuation || '');
        }
      }
    } catch (issue) {
      setError(issue.status === 503
        ? 'The service is starting up or being updated. Please try again shortly.'
        : issue.message);
      setErrorCode(issue.response?.data?.code || issue.code || '');
      setAccountNotFound(issue.status === 404);
    } finally {
      setBusy(false);
    }
  }

  return <AuthLayout
    className={administrator ? 'admin-login-auth-layout login-auth-layout auth-showcase-layout' : 'login-auth-layout auth-showcase-layout'}
    showPanelLogo={false}
    languageSelector={administrator ? <LanguageSelector/> : undefined}
    showBrandingContent={false}
    showBackgroundImage={false}
  >
    <AuthCard className="modern-login-card" showLogo={false}>
    <header className="login-page-heading">
      <span className="login-card-icon" aria-hidden="true"><LockKeyhole size={28}/></span>
      <h1>{t('signIn')}</h1>
      <p>{t('loginCardSubtitle')}</p>
    </header>
    {!callbackError && !callbackErrorDismissed && oauthNotice
      && <div className={`alert ${queryParams.get('oauth') === 'link_required' ? 'error' : 'success'}`} role={queryParams.get('oauth') === 'link_required' ? 'alert' : 'status'}>{oauthNotice}</div>}
    {registrationSucceeded && <div className="alert success" role="status">{t('registrationSuccess')}</div>}
    {passwordResetSucceeded && <div className="alert success" role="status">{t('passwordResetLoginSuccess')}</div>}
    {emailVerificationSucceeded && <div className="alert success" role="status">{t('emailVerificationVerified')}</div>}
    {sessionExpired && <div className="alert error" role="alert">{t('runtimeSessionExpired')}</div>}
    {pendingLink && <p className="oauth-link-note">{t(administrator ? 'oauthAdminLinkPasswordNote' : 'oauthAccountLinkPasswordNote')}</p>}
    {error && <div
      className={`alert ${isPendingApproval || isEmailVerificationRequired ? 'warning' : 'error'}`}
      role={isPendingApproval || isEmailVerificationRequired ? 'status' : 'alert'}
      aria-live={isPendingApproval || isEmailVerificationRequired ? 'polite' : undefined}
    >{isPendingApproval && <strong>{t('registrationAccountStatus')}: {t('pendingVerificationStatus')}</strong>}
      {isPendingApproval
        ? t('pendingApprovalLoginMessage')
        : isEmailVerificationRequired
          ? t('emailVerificationLoginRequired')
          : isAdminAccessDenied
            ? 'This account does not have administrator access. If you believe this is a mistake, contact another administrator.'
            : translateText(error, language)}{accountNotFound
      && <> <a className="text-link" href="/register" onClick={(event) => {
        event.preventDefault();
        navigateBrowserPath('/register');
      }}>{t('createAccountAction')}</a></>}</div>}
    {isAdminAccessDenied && <a className="text-link" href="/login" onClick={(event) => {
      event.preventDefault();
      onNavigate('/login');
    }}>Go to regular sign-in</a>}
    {isEmailVerificationRequired && <button
      type="button"
      className="text-link"
      disabled={busy}
      onClick={() => void resendVerificationEmail()}
    >{busy ? t('emailVerificationResending') : t('emailVerificationResend')}</button>}
    {verificationNotice && <div className="alert success" role="status">{verificationNotice}</div>}
    <form className="login-form" noValidate onSubmit={submit}>
      <label className="auth-field" htmlFor="login-email">
        <span className="sr-only">{t('emailAddress')}</span>
        <span className="auth-input-wrap">
          <Mail className="auth-input-icon" size={18} aria-hidden="true" />
          <input id="login-email" type="email" name="email" autoComplete={administrator || pendingLink ? 'username' : 'email'} autoCapitalize="none" maxLength="254" placeholder={administrator ? t('loginEmailPlaceholder') : t('emailAddress')} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'login-email-error' : undefined} required value={email} onChange={(event) => { setEmail(event.target.value); setFieldErrors((current) => ({ ...current, email: '' })); }} />
        </span>
        {fieldErrors.email && <small className="field-error" id="login-email-error" role="alert">{fieldErrors.email}</small>}
      </label>
      <label className="auth-field" htmlFor="login-password">
        <span className="sr-only" id="login-password-label">{t('password')}</span>
        <div className="password-input-wrap auth-input-wrap auth-password-wrap">
          <LockKeyhole className="auth-input-icon" size={18} aria-hidden="true" />
          <input id="login-password" aria-labelledby="login-password-label" aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'login-password-error' : undefined} name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder={t('password')} required value={password} onChange={(event) => { setPassword(event.target.value); setFieldErrors((current) => ({ ...current, password: '' })); }} />
          <button className="password-visibility" type="button" aria-label={t(showPassword ? 'hidePassword' : 'showPassword')} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
        </div>
        {fieldErrors.password && <small className="field-error" id="login-password-error" role="alert">{fieldErrors.password}</small>}
      </label>
      <div className="auth-form-options">
        <label className="remember-option" htmlFor="login-remember-me">
          <input id="login-remember-me" name="rememberMe" type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />
          <span>{t('rememberMe')}</span>
        </label>
        {showForgotPassword && <button type="button" className="text-link auth-forgot-link" onClick={() => navigateBrowserPath('/forgot-password')}>{t('forgotPassword')}</button>}
      </div>
      <button type="submit" className="button login-button" disabled={busy || loginSuccessful} aria-busy={busy}>
        {loginSuccessful
          ? t('signedIn')
          : busy
            ? <><span className="login-loading-spinner" aria-hidden="true" />{pendingLink ? t('oauthLinking') : t('signingIn')}</>
            : pendingLink
              ? t('oauthLinkAndSignIn')
              : t('signIn')}
      </button>
    </form>

    {showSocialLogin && <>
      {callbackError && <div className="oauth-callback-notice" role="alert">
        <span>{oauthNoticeFromPath(
          `?oauth=error&reason=${encodeURIComponent(callbackError.reason)}&provider=${encodeURIComponent(callbackError.provider)}`,
          language,
        )}</span>
        <button type="button" aria-label={t('dismiss')} onClick={() => {
          setCallbackError(null);
          setCallbackErrorDismissed(true);
        }}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>}
      {(!administrator || oauthAvailability.status === 'available') && <OAuthButtons
        allowedProviders={oauthAvailability.providers}
        disabledProviders={administrator ? [] : oauthAvailability.disabledProviders}
        intent={administrator ? 'admin-login' : 'login'}
        labelMode={administrator ? 'provider' : 'continue'}
        rememberMe={rememberMe}
      />}
      {oauthAvailability.status === 'loading' && <p className="oauth-status-note" role="status">{t('oauthCheckingAvailability')}</p>}
      {['invalid', 'discovery_failed', 'unreachable'].includes(oauthAvailability.status) && <div className="alert warning oauth-status-note" role="status">
        <span>{t(oauthAvailability.status === 'invalid'
          ? 'oauthProviderResponseInvalid'
          : oauthAvailability.status === 'discovery_failed'
            ? 'oauthDiscoveryFailed'
            : 'oauthServiceUnreachable')}</span>
        <button type="button" className="text-link" onClick={() => setOAuthAvailabilityAttempt((attempt) => attempt + 1)}>{t('oauthRetry')}</button>
      </div>}
    </>}
    {!administrator && <div className="login-account-links">
      <span>{t('noAccount')}</span>
      <button type="button" className="text-link" onClick={() => navigateBrowserPath('/register')}>{t('registerHere')}</button>
    </div>}
    {administrator && <div className="login-account-links">
      <span>{t('noAccount')}</span>
      <button type="button" className="text-link" onClick={() => navigateBrowserPath('/register')}>{t('createAccountAction')}</button>
    </div>}
    {!administrator && <div className="login-back-home-footer">
      <a className="login-back-home" href="/" onClick={(event) => {
        event.preventDefault();
        onNavigate('/');
      }}><Home size={17} aria-hidden="true"/><span>{t('backToHome')}</span></a>
    </div>}
  </AuthCard></AuthLayout>;
}

function EmailVerificationPage({ onNavigate = navigateBrowserPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const verificationToken = useRef(hashParams.get('token') || '');
  const linkVerificationStarted = useRef(false);
  const redirectTimer = useRef(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verified, setVerified] = useState(false);

  function finishVerification(verifiedEmail) {
    setVerified(true);
    setError('');
    setNotice(t('emailVerificationVerified'));
    redirectTimer.current = setTimeout(() => {
      onNavigate(`/login?emailVerified=1&email=${encodeURIComponent(verifiedEmail)}`);
    }, 1400);
  }

  useEffect(() => () => clearTimeout(redirectTimer.current), []);

  useEffect(() => {
    if (!verificationToken.current) return;
    const currentUrl = new URL(window.location.href);
    currentUrl.hash = '';
    window.history.replaceState(window.history.state, '', `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
  }, []);

  async function verifyLink() {
    if (!verificationToken.current || linkVerificationStarted.current || busy) return;
    linkVerificationStarted.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/platform/account/verification/verify-link', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), token: verificationToken.current }),
      });
      finishVerification(email.trim());
    } catch (issue) {
      linkVerificationStarted.current = false;
      setError(issue.status === 400
        ? t('emailVerificationLinkInvalid')
        : translateText(issue.message || t('emailVerificationLinkInvalid'), language));
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('validEmailRequired'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/platform/account/verification/resend', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setNotice(t('emailVerificationResent'));
    } catch (issue) {
      setError(issue.status === 429
        ? t('emailVerificationRateLimited')
        : translateText(issue.message || t('emailVerificationResendError'), language));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t('validEmailRequired'));
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setError(t('emailVerificationInvalid'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/platform/account/verification/verify', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), code }),
      });
      finishVerification(email.trim());
    } catch (issue) {
      setError(translateText(issue.message || t('emailVerificationInvalid'), language));
    } finally {
      setBusy(false);
    }
  }

  return <AuthLayout className="login-auth-layout" showBrandingContent={false} showBackgroundImage={false}>
    <AuthCard className="modern-login-card login-email-verification">
      <header className="login-page-heading">
        <h1>{t('emailVerificationHeading')}</h1>
        <p>{t('emailVerificationSentTo').replace('{email}', email || t('emailAddress'))}</p>
      </header>
      {error && <p className="alert error" role="alert">{error}</p>}
      {notice && <p className="alert success" role="status">{notice}</p>}
      {verificationToken.current && !verified && <button className="button login-button" type="button" disabled={busy} onClick={() => void verifyLink()}>{busy ? t('emailVerificationProcessing') : t('emailVerificationConfirm')}</button>}
      {!verificationToken.current && !verified && <form className="login-form" noValidate onSubmit={verifyCode}>
        <label className="auth-field" htmlFor="verification-email">
          <span>{t('emailAddress')}</span>
          <input id="verification-email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="auth-field" htmlFor="verification-code">
          <span>{t('emailVerificationCode')}</span>
          <input id="verification-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
        </label>
        <button className="button login-button" type="submit" disabled={busy}>{busy ? t('emailVerificationChecking') : t('emailVerificationConfirm')}</button>
      </form>}
      {!verified && <button className="text-link" type="button" disabled={busy} onClick={() => void resendCode()}>{busy ? t('emailVerificationResending') : t('emailVerificationResend')}</button>}
      <div className="auth-home-footer"><AuthHomeLink /></div>
    </AuthCard>
  </AuthLayout>;
}

function RegisterPage({
  onRegister,
  registrationEnabled = true,
  emailVerificationConfigured,
}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const passwordPolicy = usePasswordPolicy();
  const searchParams = new URLSearchParams(window.location.search);
  const [form, setForm] = useState({
    fullName: searchParams.get('name') || '',
    email: searchParams.get('email') || '',
    phone: '',
    password: '',
    confirmPassword: '',
    acceptedTerms: false,
  });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [touchedFields, setTouchedFields] = useState({});
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [oauthAvailability, setOAuthAvailability] = useState({ status: 'loading', providers: [] });
  const [callbackError, setCallbackError] = useState(() => searchParams.get('oauth') === 'error'
    ? { reason: searchParams.get('reason') || '', provider: searchParams.get('provider') || '' }
    : null);
  useEffect(() => {
    if (!callbackError) return undefined;
    const currentUrl = new URL(window.location.href);
    currentUrl.searchParams.delete('oauth');
    currentUrl.searchParams.delete('reason');
    currentUrl.searchParams.delete('provider');
    window.history.replaceState(
      window.history.state,
      '',
      `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
    );
    return undefined;
  }, [callbackError]);
  const [oauthRegistration, setOAuthRegistration] = useState({ status: 'loading', identity: null });
  useEffect(() => {
    const controller = new AbortController();
    api('/platform/oauth/registration', { signal: controller.signal })
      .then((response) => {
        const identity = response?.identity || null;
        setOAuthRegistration({ status: identity ? 'ready' : 'none', identity });
        if (identity) {
          setForm((current) => ({
            ...current,
            fullName: identity.name || current.fullName,
            email: identity.email || current.email,
          }));
        }
      })
      .catch((issue) => {
        if (issue?.name === 'AbortError') return;
        setOAuthRegistration({ status: 'none', identity: null });
      });
    return () => controller.abort();
  }, []);
  const oauthRegistrationIdentity = oauthRegistration.identity;
  useEffect(() => {
    const controller = new AbortController();
    api('/platform/oauth/providers', { signal: controller.signal })
      .then((response) => {
        const providers = getConfiguredOAuthProviders(response);
        setOAuthAvailability({ status: providers.length ? 'available' : 'unconfigured', providers });
      })
      .catch((issue) => {
        if (issue?.name === 'AbortError') return;
        setOAuthAvailability({ status: issue?.response ? 'discovery_failed' : 'unreachable', providers: [] });
      });
    return () => controller.abort();
  }, []);
  const registrationValid = !passwordPolicy.loading
    && Boolean(passwordPolicy.rules)
    && Object.values(validateRegistrationForm(form, passwordPolicy.rules)).every((errorKey) => !errorKey);
  function updateFormField(field, value) {
    const updatedForm = { ...form, [field]: value };
    setForm(updatedForm);
    setServerError('');
    setFieldErrors((current) => {
      const updatedErrors = { ...current };
      const fieldsToValidate = [field];
      const validationErrors = validateRegistrationForm(updatedForm, passwordPolicy.rules);
      for (const candidate of fieldsToValidate) {
        if (touchedFields[candidate] || validationAttempted) {
          updatedErrors[candidate] = validationErrors[candidate] ? t(validationErrors[candidate]) : '';
        } else {
          updatedErrors[candidate] = '';
        }
      }
      return updatedErrors;
    });
  }

  function validateField(field) {
    setTouchedFields((current) => ({ ...current, [field]: true }));
    const errorKey = validateRegistrationForm(form, passwordPolicy.rules)[field];
    setFieldErrors((current) => ({ ...current, [field]: errorKey ? t(errorKey) : '' }));
  }

  async function submitRegistration() {
    if (busy) return;
    setValidationAttempted(true);
    const validationErrors = validateRegistrationForm(form, passwordPolicy.rules);
    const visibleErrors = Object.fromEntries(
      Object.entries(validationErrors)
        .filter(([, errorKey]) => Boolean(errorKey))
        .map(([field, errorKey]) => [field, t(errorKey)]),
    );
    setFieldErrors(visibleErrors);
    if (Object.keys(visibleErrors).length) return;

    setServerError('');
    setBusy(true);
    try {
      const result = await onRegister({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        accountType: 'customer',
        password: form.password,
        confirmPassword: form.confirmPassword,
        acceptedTerms: form.acceptedTerms,
      });
      if (!result?.data?.registrationPending
        || result.data.status !== 'pending'
        || result.data.registrationReviewStatus !== 'pending') {
        throw new Error(t('registrationServerError'));
      }
      setRegistrationComplete(true);
    } catch (issue) {
      const duplicateField = issue.field
        || (issue.status === 409 && /email/i.test(issue.message || '') ? 'email' : '')
        || (issue.status === 409 && /phone/i.test(issue.message || '') ? 'phone' : '');
      if (['fullName', 'email', 'phone', 'acceptedTerms', 'password', 'confirmPassword'].includes(duplicateField)) {
        setFieldErrors((current) => ({ ...current, [duplicateField]: issue.message }));
      } else {
        setServerError(issue.status >= 500 || !issue.status
          ? t('registrationServerError')
          : translateText(issue.message || t('registrationServerError'), language));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    await submitRegistration();
  }
  return <AuthLayout
    className="registration-auth-layout auth-showcase-layout min-h-screen overflow-y-auto"
    languageSelector={<LanguageSelector/>}
    showBrandingContent={false}
    showBackgroundImage={false}
    showPanelLogo={false}
  ><AuthCard className="registration-card" showLogo={false}>
    <header className="registration-heading">
      <span className="auth-page-icon" aria-hidden="true"><UserPlus size={32}/></span>
      <h1>{t('customerRegistrationHeading')}</h1>
    </header>
    {!registrationEnabled && <div className="alert warning" role="status">{t('publicRegistrationDisabled')}</div>}
    {callbackError && <div className="oauth-callback-notice" role="alert">
      <span>{oauthNoticeFromPath(
        `?oauth=error&reason=${encodeURIComponent(callbackError.reason)}&provider=${encodeURIComponent(callbackError.provider)}`,
        language,
      )}</span>
      <button className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus" type="button" aria-label={t('dismiss')} onClick={() => setCallbackError(null)}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>}
    {!callbackError && oauthNoticeFromPath(window.location.search, language)
      && <div className="alert error" role="alert">{oauthNoticeFromPath(window.location.search, language)}</div>}
    {registrationComplete ? <section className="email-verification-panel registration-success-panel" role="status" aria-live="polite">
      <CircleCheck className="registration-success-icon" size={40} aria-hidden="true"/>
      <div className="alert success">{t('registrationPendingApproval')}</div>
      <dl className="registration-success-details">
        <div><dt>{t('registrationAccountStatus')}</dt><dd>{t('registrationPendingStatus')}</dd></div>
        <div><dt>{t('accountType')}</dt><dd>{t('customerRole')}</dd></div>
      </dl>
      {emailVerificationConfigured === false
        && <div className="alert warning" role="status">{t('emailVerificationAdminWarning')}</div>}
    </section> : <form onSubmit={submit} noValidate className="registration-form grid grid-cols-1 gap-3">
      <FormField
        id="registration-full-name"
        label={t('registrationFullName')}
        required
        error={fieldErrors.fullName}
        className="registration-field"
      >
        <RegistrationInput
          id="registration-full-name"
          name="fullName"
          type="text"
          Icon={UserRound}
          placeholder={t('registrationFullName')}
          autoComplete="name"
          minLength={2}
          maxLength={160}
          value={form.fullName}
          readOnly={Boolean(oauthRegistrationIdentity)}
          onChange={(event) => updateFormField('fullName', event.target.value)}
          onBlur={() => validateField('fullName')}
          required
          error={fieldErrors.fullName}
        />
      </FormField>
      <FormField
        id="registration-email"
        label={t('registrationEmailAddress')}
        required
        error={fieldErrors.email}
        className="registration-field"
      >
        <RegistrationInput
          id="registration-email"
          name="email"
          type="email"
          Icon={Mail}
          placeholder={t('registrationEmailAddress')}
          autoComplete="email"
          maxLength={254}
          value={form.email}
          readOnly={Boolean(oauthRegistrationIdentity)}
          onChange={(event) => updateFormField('email', event.target.value)}
          onBlur={() => validateField('email')}
          required
          error={fieldErrors.email}
        />
      </FormField>
      <FormField
        id="registration-phone"
        label={t('registrationPhoneLabel')}
        required
        error={fieldErrors.phone}
        className="registration-field"
      >
        <RegistrationInput
          id="registration-phone"
          name="phone"
          type="tel"
          Icon={Phone}
          autoComplete="tel"
          inputMode="tel"
          maxLength={24}
          placeholder={t('registrationPhoneLabel')}
          value={form.phone}
          onChange={(event) => updateFormField('phone', event.target.value)}
          onBlur={() => validateField('phone')}
          required
          error={fieldErrors.phone}
        />
      </FormField>
      <FormField
        id="registration-password"
        label={t('password')}
        required
        error={fieldErrors.password}
        className="registration-field registration-password-field"
      >
        <PasswordInput
          id="registration-password"
          name="password"
          value={form.password}
          Icon={LockKeyhole}
          autoComplete="new-password"
          placeholder={t('password')}
          error={fieldErrors.password}
          showLabel={t('showPassword')}
          hideLabel={t('hidePassword')}
          onChange={(event) => updateFormField('password', event.target.value)}
          onBlur={() => validateField('password')}
        />
        {form.password && <PasswordPolicyChecklist
          password={form.password}
          rules={passwordPolicy.rules}
          loading={passwordPolicy.loading}
          error={passwordPolicy.error}
        />}
      </FormField>
      <FormField
        id="registration-confirm-password"
        label={t('confirmPassword')}
        required
        error={fieldErrors.confirmPassword}
        className="registration-field registration-confirm-field"
      >
        <PasswordInput
          id="registration-confirm-password"
          name="confirmPassword"
          value={form.confirmPassword}
          Icon={LockKeyhole}
          autoComplete="new-password"
          placeholder={t('confirmPassword')}
          error={fieldErrors.confirmPassword}
          showLabel={t('showPassword')}
          hideLabel={t('hidePassword')}
          onChange={(event) => updateFormField('confirmPassword', event.target.value)}
          onBlur={() => validateField('confirmPassword')}
        />
      </FormField>
      <div className="registration-terms">
        <label htmlFor="registration-terms" className="flex min-h-11 items-start gap-3 text-sm leading-6 text-slate-700 dark:text-slate-200">
          <input
            id="registration-terms"
            name="acceptedTerms"
            type="checkbox"
            checked={form.acceptedTerms}
            onChange={(event) => updateFormField('acceptedTerms', event.target.checked)}
            onBlur={() => validateField('acceptedTerms')}
            aria-invalid={Boolean(fieldErrors.acceptedTerms)}
            aria-describedby={fieldErrors.acceptedTerms ? 'registration-terms-error' : undefined}
            required
            className="mt-1 h-5 w-5 shrink-0 rounded accent-eventhub-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus"
          />
          <span>
            {t('termsAcceptancePrefix')}
            <a href="/terms" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-semibold text-eventhub-primary underline decoration-primary-border underline-offset-2 hover:text-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus dark:text-eventhub-primary dark:hover:text-eventhub-primary">
              {t('termsConditions')}
            </a>
            {t('termsAcceptanceSuffix')}
          </span>
        </label>
        {fieldErrors.acceptedTerms && <p id="registration-terms-error" className="mt-1 text-sm text-[var(--theme-danger-text)]" role="alert">{fieldErrors.acceptedTerms}</p>}
      </div>
      {serverError && <div className="flex flex-col gap-3 rounded-xl border border-[var(--theme-danger-border)] bg-[var(--theme-danger-soft)] p-3 text-sm text-[var(--theme-danger-text)] sm:flex-row sm:items-center sm:justify-between" role="alert">
        <span>{serverError}</span>
        <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-current px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus" onClick={() => void submitRegistration()} disabled={busy}>
          {t('tryAgain')}
        </button>
      </div>}
      <button className="button login-button registration-submit-button min-h-12 w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus" type="submit" disabled={busy || !registrationEnabled || !registrationValid} aria-busy={busy}>
        {busy && <span className="registration-spinner" aria-hidden="true" />}
        {!busy && <UserPlus size={19} aria-hidden="true"/>}
        {busy ? t('creatingAccount') : t('register')}
      </button>
    </form>}
    {oauthAvailability.status === 'available' && <OAuthButtons
      allowedProviders={oauthAvailability.providers}
      intent="register"
      labelMode="continue"
    />}
    {oauthRegistrationIdentity && <p className="oauth-status-note" role="status">{t('oauthRegistrationRequired')}</p>}
    {['discovery_failed', 'unreachable', 'invalid'].includes(oauthAvailability.status)
      && <p className="oauth-status-note" role="status">{t('oauthServiceUnreachable')}</p>}
    <div className="registration-login-link"><span>{t('alreadyHaveAccount')}</span><button className="inline-flex min-h-11 items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus" type="button" onClick={() => navigateBrowserPath('/login')}>{t('signIn')}<ArrowRight size={16} aria-hidden="true"/></button></div>
  </AuthCard></AuthLayout>;
}

function ForgotPasswordPage({ onSubmit, onVerify, onReset }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [email, setEmail] = useState(() => new URLSearchParams(window.location.search).get('email') || '');
  const [step, setStep] = useState(1);
  const [otp, setOtp] = useState(() => Array(6).fill(''));
  const [resetSessionToken, setResetSessionToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [validationAttempted, setValidationAttempted] = useState(false);
  const emailInputRef = useRef(null);
  const otpInputRefs = useRef([]);

  async function submit(event) {
    event.preventDefault();
    if (step === 1) {
      const normalizedEmail = email.trim();
      if (!normalizedEmail) {
        setEmailError(t('registrationEmailRequired'));
        emailInputRef.current?.focus();
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        setEmailError(t('validEmailRequired'));
        emailInputRef.current?.focus();
        return;
      }
      setEmailError('');
      setBusy(true);
      setError('');
      setSuccess('');
      try {
        await onSubmit(normalizedEmail);
        setEmail(normalizedEmail);
        setOtp(Array(6).fill(''));
        setSuccess(t('resetOtpSent'));
        setSecondsLeft(60);
        setStep(2);
      } catch (issue) {
        setError(issue.code === 'DEMO_AUTH' ? t('resetDemoUnavailable') : issue.status === 503 ? t('resetServiceUnavailable') : issue.status === 429 ? t('resetRateLimited') : translateText(issue.message, language));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (step === 2) {
      if (otp.some((digit) => !digit)) {
        setError(t('invalidOtp'));
        return;
      }
      setBusy(true);
      setError('');
      setSuccess('');
      try {
        const result = await onVerify(email.trim(), otp.join(''));
        setResetSessionToken(result.resetSessionToken);
        setStep(3);
      } catch (issue) {
        setError(issue.code === 'DEMO_AUTH' ? t('resetDemoUnavailable') : issue.status === 400 ? t('invalidOtp') : issue.status === 429 ? t('resetRateLimited') : issue.status === 503 ? t('resetServiceUnavailable') : translateText(issue.message, language));
      } finally {
        setBusy(false);
      }
      return;
    }

    setValidationAttempted(true);
    const strongPassword = password.length >= 8 && password.length <= 128
      && new TextEncoder().encode(password).length <= 72
      && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password)
      && /[^A-Za-z0-9]/.test(password);
    if (!strongPassword) {
      setError(t('passwordInvalid'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onReset(email.trim(), resetSessionToken, password, confirmPassword);
      setPassword('');
      setConfirmPassword('');
      navigateBrowserPath(`/login?passwordReset=1&email=${encodeURIComponent(email.trim())}`);
    } catch (issue) {
      const message = issue.message === 'New password must be different from your current password.'
        ? t('passwordReuse')
        : issue.code === 'DEMO_AUTH' ? t('resetDemoUnavailable')
          : issue.status === 400 && issue.message.includes('Passwords do not match') ? t('passwordMismatch')
            : issue.status === 400 && issue.message.includes('Password must be at least') ? t('passwordInvalid')
            : issue.status === 400 ? t('resetAuthorizationExpired')
              : issue.status === 429 ? t('resetRateLimited')
                : issue.status === 503 ? t('resetServiceUnavailable') : translateText(issue.message, language);
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResending(true);
    setError('');
    setSuccess('');
    try {
      await onSubmit(email.trim());
      setOtp(Array(6).fill(''));
      setSecondsLeft(60);
      setSuccess(t('resetOtpSent'));
    } catch (issue) {
      setError(issue.code === 'DEMO_AUTH' ? t('resetDemoUnavailable') : issue.status === 503 ? t('resetServiceUnavailable') : issue.status === 429 ? t('resetRateLimited') : translateText(issue.message, language));
    } finally {
      setResending(false);
    }
  }

  function updateOtp(index, value) {
    const digits = value.replace(/\D/g, '');
    if (digits.length > 1) {
      const next = [...otp];
      digits.slice(0, 6 - index).split('').forEach((digit, offset) => { next[index + offset] = digit; });
      setOtp(next);
      otpInputRefs.current[Math.min(index + digits.length, 5)]?.focus();
      return;
    }
    const next = [...otp];
    next[index] = digits;
    setOtp(next);
    if (digits && index < 5) otpInputRefs.current[index + 1]?.focus();
  }

  function handleOtpPaste(event) {
    const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    event.preventDefault();
    setOtp(digits.padEnd(6, ' ').split('').map((digit) => digit.trim()));
    otpInputRefs.current[Math.min(digits.length, 5)]?.focus();
  }

  const passwordRequirements = [
    password.length >= 8,
    /[A-Z]/.test(password),
    /[a-z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
    new TextEncoder().encode(password).length <= 72,
  ];
  const strength = passwordRequirements.filter(Boolean).length;
  const maskedEmail = email.replace(/^(.).*(?=@)/, '$1***');

  useEffect(() => {
    if (step === 1) emailInputRef.current?.focus();
    else if (step === 2) otpInputRefs.current[0]?.focus();
    else document.querySelector('[name="reset-new-password"]')?.focus();
  }, [step]);

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const interval = window.setInterval(() => setSecondsLeft((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(interval);
  }, [secondsLeft > 0]);

  return <AuthLayout className="auth-showcase-layout reset-auth-layout" showBrandingContent={false} showBackgroundImage={false}>
    <AuthCard className="reset-card" showLogo={false}>
    <header className="login-page-heading">
      <span className="auth-page-icon" aria-hidden="true"><RefreshCw size={30}/></span>
      <h1>{step === 1 ? t('forgotPasswordTitle') : step === 2 ? t('verifyCodeTitle') : t('createNewPasswordTitle')}</h1>
      {step !== 1 && <p>{step === 2 ? <>{t('maskedEmailIntro')} <strong>{maskedEmail}</strong>.</> : t('resetPasswordRequirements')}</p>}
    </header>
    {error && <div className="alert error" role="alert" aria-live="assertive">{error}</div>}
    {success && <div className="alert success" role="status" aria-live="polite">{success}</div>}
    <form onSubmit={submit} noValidate>
      {step === 1 && <label className="field" htmlFor="forgot-password-email"><span>{t('emailAddress')}</span><div className="reset-email-control"><Mail size={21} aria-hidden="true"/><input id="forgot-password-email" ref={emailInputRef} name="email" type="email" autoComplete="email" maxLength="254" placeholder="name@example.com" value={email} onChange={(event) => { setEmail(event.target.value); setEmailError(''); }} required aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'forgot-password-email-error' : undefined} /></div>{emailError && <small id="forgot-password-email-error" className="field-error" role="alert">{emailError}</small>}</label>}
      {step === 2 && <fieldset className="otp-digit-fieldset">
        <legend>{t('otpCode')}</legend>
        <div className="otp-digit-inputs" dir="ltr">
          {Array.from({ length: 6 }, (_, index) => <input
            key={index}
            id={`forgot-password-otp-${index + 1}`}
            ref={(element) => { otpInputRefs.current[index] = element; }}
            aria-label={`${t('otpDigit')} ${index + 1}`}
            name={`otp-${index + 1}`}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            pattern="[0-9]*"
            maxLength="1"
            value={otp[index] || ''}
            onChange={(event) => updateOtp(index, event.target.value)}
            onPaste={handleOtpPaste}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' && !otp[index] && index > 0) otpInputRefs.current[index - 1]?.focus();
              if (event.key === 'ArrowLeft' && index > 0) otpInputRefs.current[index - 1]?.focus();
              if (event.key === 'ArrowRight' && index < 5) otpInputRefs.current[index + 1]?.focus();
            }}
            aria-invalid={Boolean(error)}
          />)}
        </div>
      </fieldset>}
      {step === 3 && <>
        <div className="registration-password-field">
          <label className="field" htmlFor="reset-new-password"><span>{t('newPassword')}</span><div className="password-input-wrap"><input id="reset-new-password" name="reset-new-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength="8" maxLength="128" value={password} onChange={(event) => setPassword(event.target.value)} aria-invalid={Boolean(validationAttempted && !passwordRequirements.every(Boolean))} /><button className="password-visibility" type="button" aria-label={showPassword ? t('hidePassword') : t('showPassword')} onClick={() => setShowPassword((shown) => !shown)}>{showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div></label>
        </div>
        <div className="password-strength" aria-live="polite" data-testid="password-strength-indicator"><span>{t('passwordStrength')}</span><strong className={`strength-${strength >= 4 ? 'strong' : strength >= 2 ? 'medium' : 'weak'}`}>{t(strength >= 4 ? 'strengthStrong' : strength >= 2 ? 'strengthMedium' : 'strengthWeak')}</strong></div>
        <div className="registration-confirm-field"><label className="field" htmlFor="reset-confirm-password"><span>{t('confirmPassword')}</span><div className="password-input-wrap"><input id="reset-confirm-password" name="reset-confirm-password" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" maxLength="128" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} aria-invalid={Boolean(validationAttempted && confirmPassword !== password)} /><button className="password-visibility" type="button" aria-label={showConfirmPassword ? t('hidePassword') : t('showPassword')} onClick={() => setShowConfirmPassword((shown) => !shown)}>{showConfirmPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div></label></div>
      </>}
      <button className="button login-button" type="submit" disabled={busy || (step === 1 && !email.trim()) || (step === 2 && otp.some((digit) => !digit))}>
        {busy ? <><span className="login-loading-spinner" aria-hidden="true" />{step === 1 ? t('sendingOtp') : step === 2 ? t('verifyingOtp') : t('updatingPassword')}</> : step === 1 ? t('sendOtp') : step === 2 ? t('verifyCodeAction') : t('resetPassword')}
      </button>
    </form>
    {step === 2 && <div className="otp-step-actions">
      <button className="text-link otp-resend-button" type="button" onClick={resend} disabled={resending || secondsLeft > 0 || busy}>{resending ? t('sendingOtp') : secondsLeft > 0 ? `${t('otpResendWaiting')} ${secondsLeft} ${t('seconds')}` : t('resendOtp')}</button>
      <button className="text-link" type="button" onClick={() => { setStep(1); setError(''); setSuccess(''); setOtp(Array(6).fill('')); setSecondsLeft(0); }}>{t('useDifferentEmail')}</button>
    </div>}
    <div className="reset-divider"><span>{t('authOr')}</span></div>
    <div className="auth-home-footer"><a className="auth-home-link" href="/login" onClick={(event) => { event.preventDefault(); navigateBrowserPath('/login'); }}><ArrowLeft size={16} aria-hidden="true"/><span>{t('backToSignIn')}</span></a></div>
  </AuthCard></AuthLayout>;
}

function SetPasswordPage({ onSubmit }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (!token) {
      setError(t('invitationLinkInvalid'));
      return;
    }
    if (password.length < 8 || password.length > 128 || new TextEncoder().encode(password).length > 72
      || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)
      || !/[^A-Za-z0-9]/.test(password)) {
      setError(t('registrationPasswordRequirements'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await onSubmit(token, password);
      setCompleted(true);
      setPassword('');
      setConfirmPassword('');
    } catch (issue) {
      setError(issue.status === 400 ? t('invitationLinkExpired') : issue.status === 429
        ? t('resetRateLimited') : translateText(issue.message, language));
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-wrap"><AuthCard className="reset-card">
    <div className="auth-language-row auth-language-visible"><LanguageSelector/></div>
    <p className="eyebrow">{t('setPasswordEyebrow')}</p>
    <h1>{completed ? t('setPasswordCompleteTitle') : t('setPasswordTitle')}</h1>
    <p className="muted">{completed ? t('setPasswordCompleteCopy') : t('setPasswordCopy')}</p>
    {error && <div className="alert error" role="alert">{error}</div>}
    {completed ? <button className="button login-button" type="button" onClick={() => navigateBrowserPath('/login')}>{t('backToSignIn')}</button>
      : <form onSubmit={submit}>
          <div className="registration-password-field"><PasswordField name="invite-new-password" label={t('newPassword')} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" language={language} minLength={8} maxLength={72} /></div>
          <div className="registration-confirm-field"><PasswordField name="invite-confirm-password" label={t('confirmPassword')} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" language={language} minLength={8} maxLength={72} /></div>
          <button className="button login-button" type="submit" disabled={busy}>{busy ? t('updatingPassword') : t('setPasswordAction')}</button>
        </form>}
    {!completed && <div className="auth-home-footer"><a className="auth-home-link" href="/login" onClick={(event) => { event.preventDefault(); navigateBrowserPath('/login'); }}><ArrowLeft size={16} aria-hidden="true"/><span>{t('backToSignIn')}</span></a></div>}
  </AuthCard></main>;
}

function PrivacyPage() {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack"><div className="section-header"><div><p className="eyebrow">{translate('privacyLabel', language)}</p><h2>{translate('privacyHeading', language)}</h2></div></div><div className="info-card wide"><p>{translate('privacyCopy', language)}</p></div></div></main>;
}

function TermsPage() {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack"><div className="section-header"><div><p className="eyebrow">{translate('termsLabel', language)}</p><h2>{translate('termsHeading', language)}</h2></div></div><div className="info-card wide"><p>{translate('termsCopy', language)}</p></div></div></main>;
}

function CookiePolicyPage() {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{translate('cookiePolicyLabel', language)}</p><h2>{translate('cookiePolicyHeading', language)}</h2></div></div>
    <div className="info-card wide">
      <p>{translate('cookiePolicyIntro', language)}</p>
      <h3>{translate('cookiePolicySessionsTitle', language)}</h3><p>{translate('cookiePolicySessionsCopy', language)}</p>
      <h3>{translate('cookiePolicyPreferencesTitle', language)}</h3><p>{translate('cookiePolicyPreferencesCopy', language)}</p>
      <h3>{translate('cookiePolicyControlsTitle', language)}</h3><p>{translate('cookiePolicyControlsCopy', language)}</p>
    </div>
  </div></main>;
}

function RefundPolicyPage() {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{translate('refundPolicyLabel', language)}</p><h2>{translate('refundPolicyHeading', language)}</h2></div></div>
    <div className="info-card wide">
      <p>{translate('refundPolicyIntro', language)}</p>
      <h3>{translate('refundPolicyEligibilityTitle', language)}</h3><p>{translate('refundPolicyEligibilityCopy', language)}</p>
      <h3>{translate('refundPolicyRequestsTitle', language)}</h3><p>{translate('refundPolicyRequestsCopy', language)}</p>
      <h3>{translate('refundPolicyProcessingTitle', language)}</h3><p>{translate('refundPolicyProcessingCopy', language)}</p>
    </div>
  </div></main>;
}

function HelpPage() {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack"><div className="section-header"><div><p className="eyebrow">{translate('helpLabel', language)}</p><h2>{translate('helpHeading', language)}</h2></div></div><div className="info-card wide"><p>{translate('helpCopy', language)}</p></div></div></main>;
}

function AccessDeniedPage({ onNavigate, adminPermissionRequired = false }) {
  const language = useLanguage();
  const message = adminPermissionRequired ? 'adminPermissionDeniedCopy' : 'accessDeniedCopy';
  return <main className="page-shell"><div className="content-stack"><div className="info-card wide danger-card"><Logo size="md" variant="full"/><p className="eyebrow">403 · {translate('accessDenied', language)}</p><h2>{translate('accessDeniedTitle', language)}</h2><p>{translate(message, language)}</p><button className="button" onClick={() => onNavigate('/')}>{translate('backHome', language)}</button></div></div></main>;
}

function Navigate({ to, replace = false }) {
  useEffect(() => {
    const currentPath = `${window.location.pathname}${window.location.search}`;
    if (currentPath === to) return;
    if (replace) window.history.replaceState({}, '', to);
    else window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [replace, to]);
  return null;
}

function ProtectedRoute({ user, allowedRoles, onNavigate, children }) {
  if (!user) {
    const continuation = `${window.location.pathname}${window.location.search}`;
    const loginPath = allowedRoles.includes('admin') ? '/admin/login' : '/login';
    if (continuation !== loginPath) {
      try {
        window.sessionStorage.setItem('eventhub_after_login', continuation);
      } catch (error) {
        console.error('Protected-page continuation could not be saved:', error);
      }
    }
    return <Navigate to={loginPath} replace />;
  }
  const mappedRole = mainRoleForRole(user.role);
  const userRole = mappedRole === 'admin'
    ? (user.isAdministrator === true ? 'admin' : null)
    : mappedRole;
  if (!allowedRoles.includes(userRole)) {
    return <AccessDeniedPage onNavigate={onNavigate} />;
  }
  return children ?? null;
}

function NotFoundPage({ onNavigate }) {
  const language = useLanguage();
  return <main className="page-shell"><div className="content-stack"><div className="info-card wide danger-card"><Logo size="md" variant="full"/><p className="eyebrow">404</p><h2>{translate('pageNotFound', language)}</h2><p>{translate('pageNotFoundCopy', language)}</p><button className="button" onClick={() => onNavigate('/')}>{translate('returnHome', language)}</button></div></div></main>;
}

function ProviderServicesWorkspace({ user, onLogout, onUserChange, activeView, onViewChange }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const slug = activeView;
  const changeView = useCallback((view) => onViewChange('services', view), [onViewChange]);
  const [data, setData] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [secondaryError, setSecondaryError] = useState('');
  const [documentBusy, setDocumentBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  async function uploadProviderVerificationDocuments(event) {
    const files = Array.from(event.target.files || []);
    const invalid = files.find((file) => !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024);
    if (invalid) {
      setError('Upload PDF, JPEG, or PNG files that are no larger than 5 MB each.');
      event.target.value = '';
      return;
    }
    if (!files.length) return;
    setDocumentBusy(true);
    setError('');
    try {
      for (const file of files) {
        await api(`/vendor/verification/documents?filename=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': file.type },
        });
      }
      const response = await api('/vendor/verification');
      setData((current) => ({ ...current, verification: response.data }));
      event.target.value = '';
    } catch (issue) {
      setError(issue.message || 'Unable to upload verification documents.');
    } finally {
      setDocumentBusy(false);
    }
  }

  async function downloadProviderVerificationDocument(document) {
    try {
      const file = await api(`/vendor/verification/documents/${document.id}`, { responseType: 'blob' });
      if (!file?.size) throw new Error('The verification document is empty or unavailable.');
      const objectUrl = URL.createObjectURL(file);
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = document.original_name || 'verification-document';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (issue) {
      setError(issue.message || 'Unable to download the verification document.');
    }
  }

  useEffect(() => {
    if (slug === 'payments') {
      setLoading(false);
      setError('');
      setSecondaryError('');
      return undefined;
    }
    const controller = new AbortController();
    async function load() {
      try {
        setLoading(true);
        setError('');
        setSecondaryError('');
        const endpoints = getProviderServiceDashboardEndpoints(slug);
        const owner = user.id == null ? null : `provider:${user.id}`;
        if (!['account', 'categories'].includes(slug)) {
          const profileResponse = await requestDashboardData(api, owner, '/vendor/profile', controller.signal);
          if (controller.signal.aborted) return;
          if (!profileResponse.data) {
            changeView('profile');
            return;
          }
        }
        if (slug === 'overview') {
          const overviewResponse = await requestDashboardData(api, owner, '/vendor/overview', controller.signal);
          if (controller.signal.aborted) return;
          setData((current) => ({ ...current, overview: overviewResponse.data }));
          setLoading(false);

          const secondaryEndpoints = endpoints.filter((endpoint) => endpoint !== 'overview');
          const secondaryResults = await Promise.allSettled(secondaryEndpoints.map((endpoint) => (
            requestDashboardData(api, owner, `/vendor/${endpoint}`, controller.signal)
          )));
          if (controller.signal.aborted) return;
          const next = {};
          const failures = [];
          secondaryResults.forEach((result, index) => {
            if (result.status === 'fulfilled') next[secondaryEndpoints[index]] = result.value.data;
            else failures.push(result.reason?.message || 'A dashboard section could not be loaded.');
          });
          setData((current) => ({ ...current, ...next }));
          if (failures.length) setSecondaryError(failures.join(' '));
          return;
        }
        const results = await Promise.all(endpoints.map((endpoint) => (
          requestDashboardData(api, owner, `/vendor/${endpoint}`, controller.signal)
        )));
        if (controller.signal.aborted) return;
        const next = {};
        endpoints.forEach((endpoint, index) => { next[endpoint] = results[index].data; });
        setData((current) => ({ ...current, ...next }));
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [refreshKey, slug, user.id]);

  const renderSection = () => {
    if (slug === 'payments') return <ProviderServiceWorkspace view={slug} data={data} api={api} user={user} onNavigate={changeView} onUserChange={onUserChange} onRefresh={() => setRefreshKey((current) => current + 1)} />;
    if (loading) return <div className="loading"><span className="spinner"/>{t('loading')}</div>;
    if (error) return <section className="dashboard-error" role="alert"><div className="alert error">{error}</div><button className="button" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry dashboard</button></section>;
    if (slug !== 'verification') return <>{secondaryError && <div className="alert error" role="alert">{secondaryError} <button className="text-action" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry dashboard</button></div>}<ProviderServiceWorkspace view={slug} data={data} api={api} user={user} onNavigate={changeView} onUserChange={onUserChange} onRefresh={() => setRefreshKey((current) => current + 1)} /></>;

    switch (slug) {
      case 'overview':
        return <div className="organizer-shell"><div className="welcome"><div><p className="eyebrow">{t('providerDashboard')}</p><h2>{t('businessOverview')}</h2><p className="muted">{t('monitorBusiness')}</p></div><button className="button secondary" onClick={onLogout}>{t('logout')}</button></div><div className="metric-grid"><article className="metric-card"><p>{t('totalListedServices')}</p><strong>{data.overview?.totalServices ?? 0}</strong><span>{data.overview?.activeServices ?? 0} {t('activeLabel')}</span></article><article className="metric-card"><p>{t('pendingRequests')}</p><strong>{data.overview?.pendingBookings ?? 0}</strong><span>{data.overview?.pendingQuotations ?? 0} {t('pendingQuotations')}</span></article><article className="metric-card"><p>{t('confirmedBookingsLabel')}</p><strong>{data.overview?.confirmedBookings ?? 0}</strong><span>{data.overview?.upcomingDates ?? 0} {t('upcomingDates')}</span></article><article className="metric-card"><p>{t('grossEarnings')}</p><strong>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(data.overview?.totalEarnings ?? 0)}</strong><span>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(data.overview?.pendingPayouts ?? 0)} {t('pendingPayouts')}</span></article></div><div className="two-column-layout"><article className="panel"><div className="panel-header"><h3>{t('recentBookingRequests')}</h3><button className="button secondary small">{t('openRequests')}</button></div><div className="list-stack">{(data['booking-requests'] || []).slice(0, 3).map((entry) => <div key={entry.id} className="list-card"><div><strong>{entry.customer}</strong><small>{entry.service} • {entry.date}</small></div><span className="pill pending">{translateText(entry.status, language)}</span></div>)}</div></article><article className="panel"><div className="panel-header"><h3>{t('topPerformers')}</h3></div><div className="list-stack">{(data.services || []).slice(0, 3).map((service) => <div key={service.id} className="list-card"><div><strong>{service.name}</strong><small>{service.category}</small></div><span className="pill active">{translateText(service.status, language)}</span></div>)}</div></article></div></div>;
      case 'profile':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">BUSINESS PROFILE</p><h2>Business information</h2><p className="muted">Manage your public-facing vendor identity and service coverage.</p></div><button className="button secondary">Preview public profile</button></div><div className="panel profile-panel"><div className="profile-avatar">{data.profile?.businessName?.slice(0,1) || 'G'}</div><div><h3>{data.profile?.businessName}</h3><p className="muted">{data.profile?.businessType}</p><p>{data.profile?.serviceLocation}</p></div></div><div className="panel" style={{padding:'20px'}}><div className="field"><span>Business name</span><input value={data.profile?.businessName || ''} readOnly /></div><div className="field"><span>Business description</span><textarea rows="4" value={data.profile?.description || ''} readOnly /></div><div className="field"><span>Website</span><input value={data.profile?.website || ''} readOnly /></div></div></div>;
      case 'verification':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PROVIDER VERIFICATION</p><h2>Verification status</h2><p className="muted">Track your provider application, submitted documents, and review updates.</p></div></div><div className="metric-grid"><article className="metric-card"><p>Status</p><strong>{data.verification?.status || 'Pending'}</strong><span>{data.verification?.reasons?.[0] || data.verification?.reviewProgress || 'Under review'}</span></article><article className="metric-card"><p>Submitted</p><strong>{data.verification?.submittedAt ? new Date(data.verification.submittedAt).toLocaleDateString() : '—'}</strong><span>Application date</span></article></div><div className="panel" style={{padding:'20px'}}><h3>Verification documents</h3>{['pending','under_review','information_requested'].includes(data.verification?.status) && <label className="field"><span>{documentBusy ? 'Uploading…' : 'Add documents (PDF, JPEG, or PNG; up to 5 MB each)'}</span><input type="file" accept="application/pdf,image/jpeg,image/png" multiple disabled={documentBusy} onChange={uploadProviderVerificationDocuments}/></label>}<div className="list-stack">{(data.verification?.documents || []).map((doc) => <div key={doc.id} className="list-card"><div><strong>{doc.original_name}</strong><small>{doc.content_type} · {Math.ceil(doc.file_size / 1024)} KB · Private document</small></div><button className="button secondary small" type="button" onClick={() => downloadProviderVerificationDocument(doc)}>Download</button></div>)}</div>{(data.verification?.history || []).length > 0 && <><h3>Verification history</h3><div className="list-stack">{data.verification.history.map((entry, index) => <div key={`${entry.created_at}-${index}`} className="list-card"><div><strong>{entry.from_status ? `${entry.from_status.replaceAll('_', ' ')} → ` : ''}{entry.to_status.replaceAll('_', ' ')}</strong><small>{entry.reason} · {new Date(entry.created_at).toLocaleString()}</small></div></div>)}</div></>}</div></div>;
      case 'services':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">MY SERVICES</p><h2>Service portfolio</h2><p className="muted">Search, filter, view, and manage all services owned by your business.</p></div><button className="button">+ Add service</button></div><div className="table-wrap"><table><thead><tr><th>Name</th><th>Category</th><th>Status</th><th>Price</th><th>Bookings</th></tr></thead><tbody>{(data.services || []).map((service) => <tr key={service.id}><td>{service.name}</td><td>{service.category}</td><td><span className="pill active">{service.status}</span></td><td>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(service.price)}</td><td>{service.bookings}</td></tr>)}</tbody></table></div></div>;
      case 'add-edit-services':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">ADD AND EDIT SERVICES</p><h2>Create or update a service listing</h2><p className="muted">Save drafts, submit for publication, and update service details without affecting existing bookings.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="field"><span>Service name</span><input value="Wedding Catering" readOnly /></div><div className="field"><span>Category</span><input value="Catering" readOnly /></div><div className="field"><span>Description</span><textarea rows="4" value="Premium wedding catering with menu customization and staffing." readOnly /></div><div className="field"><span>Price</span><input value="48000" readOnly /></div></div></div>;
      case 'categories':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">SERVICE CATEGORIES</p><h2>Platform categories</h2><p className="muted">Assign each service to a platform-approved category.</p></div></div><div className="list-stack">{(data.categories || []).map((category) => <div key={category.id} className="list-card"><div><strong>{category.name}</strong><small>{category.description}</small></div><span className="pill active">{category.active ? 'Active' : 'Inactive'}</span></div>)}</div></div>;
      case 'pricing':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PRICING AND PACKAGES</p><h2>Package pricing</h2><p className="muted">Set base pricing and package terms while preserving historical booking values.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="budget-stack">{(data.pricing?.packages || []).map((pkg) => <div className="report-row" key={pkg.name}><span>{pkg.name}</span><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(pkg.price)}</strong></div>)}</div></div></div>;
      case 'availability':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">AVAILABILITY CALENDAR</p><h2>Availability schedule</h2><p className="muted">Mark dates available, blocked, or already reserved for your services.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.availability?.schedule || []).map((item) => <div key={item.date} className="list-card"><div><strong>{item.date}</strong><small>Business hours: {data.availability?.businessHours}</small></div><span className="pill active">{item.status}</span></div>)}</div></div></div>;
      case 'requests':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">BOOKING REQUESTS</p><h2>Incoming requests</h2><p className="muted">Review and respond to new requests before confirming a service.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data['booking-requests'] || []).map((request) => <div key={request.id} className="list-card"><div><strong>{request.customer}</strong><small>{request.service} • {request.date}</small></div><span className="pill pending">{request.status}</span></div>)}</div></div></div>;
      case 'confirmed':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">CONFIRMED BOOKINGS</p><h2>Confirmed events</h2><p className="muted">Track active commitments and service delivery status.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.bookings || []).map((booking) => <div key={booking.id} className="list-card"><div><strong>{booking.customer}</strong><small>{booking.service}</small></div><span className="pill active">{booking.status}</span></div>)}</div></div></div>;
      case 'history':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">BOOKING HISTORY</p><h2>Historical records</h2><p className="muted">Review completed, rejected, and cancelled bookings while preserving service history.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.history || []).map((entry) => <div key={entry.id} className="list-card"><div><strong>{entry.service}</strong><small>{entry.status}</small></div><span>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(entry.amount)}</span></div>)}</div></div></div>;
      case 'quotations':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">QUOTATIONS</p><h2>Service quotations</h2><p className="muted">Review customer requests and respond with a quote or decline them.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.quotations || []).map((quote) => <article key={quote.id} className="list-card"><div><strong>{quote.customer} · {quote.service}</strong><small>{quote.event || 'Event not specified'} {quote.validUntil ? `· Valid through ${quote.validUntil}` : ''}</small>{quote.status === 'Draft' ? <ProviderQuoteResponseForm quote={quote} onResponded={(result) => setData((current) => ({ ...current, quotations: current.quotations.map((item) => item.id === result.id ? { ...item, status: result.status === 'sent' ? 'Sent' : 'Declined', amount: result.amount ?? item.amount, validUntil: result.validUntil ?? item.validUntil } : item) }))}/> : <><small>{quote.currency} {Number(quote.amount).toLocaleString()}</small>{quote.notes && <small>{quote.notes}</small>}</>}</div><span className={`pill ${quote.status === 'Draft' ? 'pending' : 'active'}`}>{quote.status}</span></article>)}</div></div></div>;
      case 'payments':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PAYMENTS AND EARNINGS</p><h2>Financial overview</h2><p className="muted">Track payout progress, fees, and earnings by transaction.</p></div></div><div className="metric-grid"><article className="metric-card"><p>Gross earnings</p><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(data.payments?.earnings ?? 0)}</strong><span>Platform accounting total</span></article><article className="metric-card"><p>Pending payouts</p><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(data.payments?.pendingPayouts ?? 0)}</strong><span>Awaiting processing</span></article><article className="metric-card"><p>Platform fees</p><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits:0 }).format(data.payments?.fees ?? 0)}</strong><span>Commission and service fees</span></article></div></div>;
      case 'messages':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">CUSTOMER MESSAGES</p><h2>Conversation history</h2><p className="muted">Access only authorized conversations linked to your bookings or quotations.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.messages || []).map((message) => <div key={message.id} className="list-card"><div><strong>{message.sender}</strong><small>{message.body}</small></div><span className="pill active">{message.unread ? 'Unread' : 'Read'}</span></div>)}</div></div></div>;
      case 'reviews':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">REVIEWS AND RATINGS</p><h2>Customer feedback</h2><p className="muted">Review ratings, comments, and your response history.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.reviews || []).map((review) => <div key={review.id} className="list-card"><div><strong>{review.customer}</strong><small>{'★'.repeat(review.rating)} {review.comment}</small></div><span className="pill active">{review.response ? 'Responded' : 'Awaiting response'}</span></div>)}</div></div></div>;
      case 'notifications':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">NOTIFICATIONS</p><h2>Recent alerts</h2><p className="muted">Stay updated on bookings, quotations, payouts, and verification changes.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="list-stack">{(data.notifications || []).map((item) => <div key={item.id} className="list-card"><div><strong>{item.title}</strong><small>{item.read ? 'Read' : 'Unread'}</small></div><span className="pill pending">{item.read ? 'Read' : 'New'}</span></div>)}</div></div></div>;
      case 'reports':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">REPORTS</p><h2>Business performance</h2><p className="muted">View real vendor-specific reports only for the data you own.</p></div></div><div className="panel" style={{padding:'20px'}}><div className="budget-stack"><div className="report-row"><span>Total listings</span><strong>{data.reports?.totalListings || 0}</strong></div><div className="report-row"><span>Popular service</span><strong>{(data.reports?.popularServices || [])[0] || '—'}</strong></div><div className="report-row"><span>Accepted bookings</span><strong>{data.reports?.bookingStatus?.accepted || 0}</strong></div></div></div></div>;
      case 'account':
        return <div className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PROFILE</p><h2>Personal account</h2><p className="muted">Manage your login profile separately from your public business profile.</p></div></div><div className="panel profile-panel"><ProfilePhotoDisplay user={user}/><div><h3>{user.name || user.full_name}</h3><p className="muted">{user.email}</p><p>{t('providerDashboard')}</p></div></div><div className="panel" style={{padding:'20px'}}><div className="field"><span>Full name</span><input value={data.account?.fullName || ''} readOnly /></div><div className="field"><span>Email</span><input value={data.account?.email || ''} readOnly /></div><div className="field"><span>Role</span><input value={t('providerDashboard')} readOnly /></div></div></div>;
      case 'logout':
        onLogout();
        return null;
      default:
        return <div className="alert warning">This vendor module is ready for expansion.</div>;
    }
  };

  return renderSection();
}

function CustomerDashboard({ user, onLogout, onUserChange, onNavigatePublic }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [slug, setSlug] = useState(() => getCustomerDashboardView(window.location.search));
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [discoverSearchRevision, setDiscoverSearchRevision] = useState(0);
  const [engagementCounts, setEngagementCounts] = useState({ messages: 0, notifications: 0 });
  const [data, setData] = useState({});
  const [error, setError] = useState('');
  const [secondaryError, setSecondaryError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const [eventFormError, setEventFormError] = useState('');
  const [eventSaving, setEventSaving] = useState(false);
  const [eventForm, setEventForm] = useState({
    title: '',
    type: '',
    city: '',
    startDate: '',
    endDate: '',
    budget: '',
    guestCount: '',
    notes: '',
  });
  const customerMenu = CUSTOMER_DASHBOARD_NAVIGATION.map(({ id, mainItemId, labelKey }) => ({
    id,
    label: labelKey,
    items: [[mainItemId, labelKey, customerSidebarGroupIcons[id],
      id === 'engagement' ? engagementCounts.messages + engagementCounts.notifications : 0]],
  }));
  useEffect(() => {
    const syncDashboardView = () => {
      setSlug(getCustomerDashboardView(window.location.search));
    };
    syncDashboardView();
    window.addEventListener('popstate', syncDashboardView);
    return () => window.removeEventListener('popstate', syncDashboardView);
  }, []);

  function navigateCustomerView(view) {
    if (view === 'logout') {
      onLogout();
      return;
    }

    if (typeof view === 'string' && view.startsWith('/')) {
      onNavigatePublic(view);
      return;
    }

    const path = customerDashboardViewPath(view);
    if (!path) return;
    if (`${window.location.pathname}${window.location.search}` !== path) {
      window.history.pushState({}, '', path);
    }
    setSlug(view);
    setSidebarOpen(false);
  }

  function searchCustomerDiscover(query) {
    const path = customerDiscoverSearchPath(query, window.location.search);
    if (`${window.location.pathname}${window.location.search}` !== path) {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    setSlug('discover');
    setDiscoverSearchRevision((revision) => revision + 1);
    setSidebarOpen(false);
  }

  async function createEvent(event) {
    event.preventDefault();
    setEventSaving(true);
    setEventFormError('');
    try {
      const response = await api('/platform/events', {
        method: 'POST',
        body: JSON.stringify(eventForm),
      });
      setData((current) => ({ ...current, events: [response.data, ...(current.events || [])] }));
      setEventFormOpen(false);
      setEventForm({
        title: '',
        type: '',
        city: '',
        startDate: '',
        endDate: '',
        budget: '',
        guestCount: '',
        notes: '',
      });
    } catch (issue) {
      setEventFormError(issue.message);
    } finally {
      setEventSaving(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        setLoading(true);
        setError('');
        setSecondaryError('');
        const endpoints = getCustomerDashboardEndpoints(slug);
        const owner = user.id == null ? null : `customer:${user.id}`;
        if (slug === 'overview') {
          const overviewRequests = createCustomerDashboardOverviewRequests(
            api,
            owner,
            controller.signal,
            requestDashboardData,
          );
          const overviewResponse = await overviewRequests.overview;
          if (controller.signal.aborted) return;
          setData({ overview: overviewResponse.data });
          setLoading(false);

          const { secondaryEndpoints } = overviewRequests;
          const secondaryResults = await overviewRequests.secondary;
          if (controller.signal.aborted) return;
          const next = {};
          const objectEndpoints = new Set(['profile']);
          const failures = [];
          secondaryResults.forEach((result, index) => {
            const endpoint = secondaryEndpoints[index];
            if (result.status === 'fulfilled') {
              next[endpoint] = result.value?.data ?? (objectEndpoints.has(endpoint) ? {} : []);
            } else {
              failures.push(result.reason?.message || 'A dashboard section could not be loaded.');
            }
          });
          setData((current) => ({ ...current, ...next }));
          if (failures.length) setSecondaryError(failures.join(' '));
          return;
        }
        const results = await Promise.all(endpoints.map((endpoint) => (
          requestDashboardData(api, owner, `/customer/${endpoint}`, controller.signal)
        )));
        if (controller.signal.aborted) return;
        const next = {};
        const objectEndpoints = new Set(['overview', 'profile']);
        endpoints.forEach((endpoint, index) => {
          next[endpoint] = results[index]?.data ?? (objectEndpoints.has(endpoint) ? {} : []);
        });
        setData(next);
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [refreshKey, slug, user.id]);

  const renderSection = () => {
    if (slug === 'discover') return <CustomerDiscover key={discoverSearchRevision} api={api} user={user} onNavigate={navigateCustomerView}/>;
    if (slug === 'products') return <CustomerProductsManagement api={api} onNavigate={navigateCustomerView}/>;
    if (['product-marketplace', 'product-requests', 'product-orders', 'product-payments'].includes(slug)) {
      return <CustomerProductMarketplace api={api} view={slug} onNavigate={navigateCustomerView}/>;
    }
    if (['favorites', 'reviews', 'messages', 'notifications'].includes(slug)) {
      return <CustomerEngagement
        activeTab={slug}
        api={api}
        user={user}
        onNavigate={navigateCustomerView}
        onCountsChange={setEngagementCounts}
      />;
    }
    if (loading && slug !== 'overview') return <div className="loading"><span className="spinner"/>{t('loading')}</div>;
    if (error && slug !== 'overview') return <div className="alert error" role="alert">{error}<button className="text-action" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry dashboard</button></div>;
    if (slug === 'overview') return <CustomerDashboardOverview
      data={data.overview}
      user={user}
      loading={loading}
      error={error}
      onRetry={() => setRefreshKey((current) => current + 1)}
      onNavigate={navigateCustomerView}
      onNavigatePublic={onNavigatePublic}
    />;
    if (slug === 'browse-events') {
      return <ErrorBoundary key={slug}>
        <EventsPage
          onNavigate={onNavigatePublic}
          user={user}
          currentPath={`${window.location.pathname}${window.location.search}`}
        />
      </ErrorBoundary>;
    }
    return <>{secondaryError && <div className="alert error" role="alert">{secondaryError} <button className="text-action" type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry dashboard</button></div>}<ErrorBoundary key={slug}>
      <CustomerWorkspace
        view={getCustomerDashboardWorkspaceView(slug)}
        data={data}
        api={api}
        user={user}
        onNavigate={navigateCustomerView}
        onNavigatePublic={onNavigatePublic}
        onUserChange={onUserChange}
        onRefresh={() => setRefreshKey((current) => current + 1)}
      />
    </ErrorBoundary></>;

    switch (slug) {
      case 'overview':
        return <section className="organizer-shell"><div className="welcome"><div><p className="eyebrow">{t('customerDashboard')}</p><h2>{t('customerWelcome')}, {user.name || user.full_name || t('customerArea')}</h2><p className="muted">{t('trackBookings')}</p></div><div className="header-actions"><LanguageSelector user={user}/><button className="button secondary" onClick={onLogout}>{t('logout')}</button></div></div><div className="metric-grid"><article className="metric-card"><p>{t('totalBookings')}</p><strong>{data.overview?.totalBookings ?? 0}</strong><span>{data.overview?.pendingBookings ?? 0} {t('pendingLabel')}</span></article><article className="metric-card"><p>{t('confirmedLabel')}</p><strong>{data.overview?.confirmedBookings ?? 0}</strong><span>{data.overview?.upcomingEvents ?? 0} {t('upcomingEvents')}</span></article><article className="metric-card"><p>{t('outstandingPayments')}</p><strong>{data.overview?.outstandingPayments ?? 0}</strong><span>{data.overview?.pendingQuotations ?? 0} {t('openQuotations')}</span></article><article className="metric-card"><p>{t('unreadMessages')}</p><strong>{data.overview?.unreadMessages ?? 0}</strong><span>{data.overview?.unreadNotifications ?? 0} {t('notificationsLabel')}</span></article></div><div className="two-column-layout"><article className="panel"><div className="panel-header"><h3>{t('recentBookings')}</h3><button className="button secondary small">{t('openBookings')}</button></div><div className="list-stack">{(data.bookings || []).slice(0,4).map((booking) => <div key={booking.id} className="list-card"><div><strong>{booking.serviceTitle}</strong><small>{booking.reference} • {translateText(booking.status, language)}</small></div><span>{formatCustomerMoney(booking.quotedAmount, booking.currency)}</span></div>)}</div></article><article className="panel"><div className="panel-header"><h3>{t('savedProviders')}</h3></div><div className="list-stack">{(data.favorites || []).slice(0,3).map((vendor) => <div key={vendor.id} className="list-card"><div><strong>{vendor.name}</strong><small>{vendor.city}</small></div><span className="pill active">{t('savedProviders')}</span></div>)}</div></article></div></section>;
      case 'vendors':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">BROWSE VENDORS</p><h2>Discover trusted event service providers</h2><p className="muted">Search by city, category, rating, and price to compare and save the right match.</p></div></div><div className="panel" style={{ padding: '20px' }}><div className="toolbar"><input className="field-input" placeholder="Search vendor name" /><select className="filter-select"><option>All categories</option>{(data.categories || []).map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select><select className="filter-select"><option>Any rating</option><option>4.5+</option><option>4.8+</option></select></div><div className="table-wrap"><table><thead><tr><th>Provider</th><th>Category</th><th>Location</th><th>Verified</th><th>Rating</th><th>From</th></tr></thead><tbody>{(data.vendors || []).map((vendor) => <tr key={vendor.id}><td>{vendor.name}</td><td>{vendor.category}</td><td>{vendor.city}</td><td><span className="pill active">{vendor.verified ? 'Verified' : 'Unverified'}</span></td><td>{vendor.rating?.toFixed ? vendor.rating.toFixed(1) : '—'}★</td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(vendor.priceFrom || 0)}</td></tr>)}</tbody></table></div></div></section>;
      case 'services':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">SEARCH SERVICES</p><h2>Find available service packages</h2><p className="muted">Use category, price, location, and rating filters to shortlist the right suppliers.</p></div></div><div className="panel" style={{ padding: '20px' }}><div className="toolbar"><input className="field-input" placeholder="Search services or descriptions" /><select className="filter-select"><option>Location</option><option>Addis Ababa</option><option>Bahir Dar</option></select><select className="filter-select"><option>Price range</option><option>Under 50,000 ETB</option><option>50,000“100,000 ETB</option></select></div><div className="table-wrap"><table><thead><tr><th>Service</th><th>Category</th><th>Location</th><th>Price</th><th>Rating</th></tr></thead><tbody>{(data.services || []).map((service) => <tr key={service.id}><td>{service.title}</td><td>{service.category}</td><td>{service.city}</td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: service.currency || 'ETB', maximumFractionDigits: 0 }).format(service.price || 0)}</td><td>{service.rating?.toFixed ? service.rating.toFixed(1) : '—'}★</td></tr>)}</tbody></table></div></div></section>;
      case 'categories':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">SERVICE CATEGORIES</p><h2>Explore event service groups</h2><p className="muted">Browse active platform categories and discover all available offerings.</p></div></div><div className="list-stack">{(data.categories || []).map((category) => <div key={category.id} className="list-card"><div><strong>{category.name}</strong><small>{category.description}</small></div><span className="pill active">{category.active ? 'Active' : 'Inactive'}</span></div>)}</div></section>;
      case 'bookings':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">MY BOOKINGS</p><h2>Current reservations</h2><p className="muted">Track status, payment state, and required action on each booking.</p></div></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Service</th><th>Status</th><th>Amount</th><th>Event date</th></tr></thead><tbody>{(data.bookings || []).map((booking) => <tr key={booking.id}><td>{booking.reference}</td><td>{booking.serviceTitle}</td><td><span className="pill pending">{booking.status}</span></td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: booking.currency || 'ETB', maximumFractionDigits: 0 }).format(booking.quotedAmount || 0)}</td><td>{booking.eventDate}</td></tr>)}</tbody></table></div></section>;
      case 'history':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">BOOKING HISTORY</p><h2>Completed and closed reservations</h2><p className="muted">Review past bookings, payments, refunds, and any prior cancellation history.</p></div></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Service</th><th>Status</th><th>Amount</th></tr></thead><tbody>{(data.history || []).map((booking) => <tr key={booking.id}><td>{booking.reference}</td><td>{booking.serviceTitle}</td><td>{booking.status}</td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: booking.currency || 'ETB', maximumFractionDigits: 0 }).format(booking.quotedAmount || 0)}</td></tr>)}</tbody></table></div></section>;
      case 'events':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">MY EVENTS</p><h2>Event coordination</h2><p className="muted">Manage each event, vendor link, guest count, and plan budget without creating an automatic payment.</p></div><button className="button" onClick={() => { setEventFormError(''); setEventFormOpen(true); }}>+ New event</button></div>{eventFormOpen && <form className="panel" style={{ padding: '20px', marginBottom: '20px' }} onSubmit={createEvent}><h3>Create event</h3>{eventFormError && <div className="alert error">{eventFormError}</div>}<div className="form-grid"><label className="field"><span>Event name</span><input required minLength="2" maxLength="180" value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}/></label><label className="field"><span>Event type</span><input required minLength="2" maxLength="80" value={eventForm.type} onChange={(e) => setEventForm({ ...eventForm, type: e.target.value })}/></label><label className="field"><span>City</span><input maxLength="120" value={eventForm.city} onChange={(e) => setEventForm({ ...eventForm, city: e.target.value })}/></label><label className="field"><span>Start date</span><input type="datetime-local" required value={eventForm.startDate} onChange={(e) => setEventForm({ ...eventForm, startDate: e.target.value })}/></label><label className="field"><span>End date (optional)</span><input type="datetime-local" min={eventForm.startDate || undefined} value={eventForm.endDate} onChange={(e) => setEventForm({ ...eventForm, endDate: e.target.value })}/></label><label className="field"><span>Budget (optional)</span><input type="number" min="0" max="100000000" step="0.01" value={eventForm.budget} onChange={(e) => setEventForm({ ...eventForm, budget: e.target.value })}/></label><label className="field"><span>Guest count (optional)</span><input type="number" min="1" max="100000" step="1" value={eventForm.guestCount} onChange={(e) => setEventForm({ ...eventForm, guestCount: e.target.value })}/></label><label className="field"><span>Notes</span><textarea rows="3" maxLength="2000" value={eventForm.notes} onChange={(e) => setEventForm({ ...eventForm, notes: e.target.value })}/></label></div><div className="header-actions"><button className="button secondary" type="button" disabled={eventSaving} onClick={() => setEventFormOpen(false)}>Cancel</button><button className="button" disabled={eventSaving}>{eventSaving ? 'Creating…' : 'Save as draft'}</button></div></form>}<div className="table-wrap"><table><thead><tr><th>Event</th><th>Type</th><th>Date</th><th>Guests</th><th>Budget</th></tr></thead><tbody>{(data.events || []).map((event) => <tr key={event.id}><td>{event.title}</td><td>{event.type}</td><td>{new Date(event.startDate || event.date).toLocaleDateString()}</td><td>{event.guestCount ?? '—'}</td><td>{event.budget === null || event.budget === undefined ? '—' : new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(event.budget)}</td></tr>)}</tbody></table></div></section>;
      case 'favorites':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">SAVED VENDORS</p><h2>Favorite providers</h2><p className="muted">Revisit shortlisted vendors and compare services before booking.</p></div></div><div className="list-stack">{(data.favorites || []).map((vendor) => <div key={vendor.id} className="list-card"><div><strong>{vendor.name}</strong><small>{vendor.city}</small></div><span className="pill active">Saved</span></div>)}</div></section>;
      case 'quotations':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">REQUEST QUOTATIONS</p><h2>Quotation tracker</h2><p className="muted">Review vendor proposals, request revisions, and accept only the terms you approve.</p></div></div><div className="table-wrap"><table><thead><tr><th>Provider</th><th>Service</th><th>Status</th><th>Amount</th></tr></thead><tbody>{(data.quotations || []).map((quotation) => <tr key={quotation.id}><td>{quotation.vendorId}</td><td>{quotation.service}</td><td>{quotation.status}</td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(quotation.amount || 0)}</td></tr>)}</tbody></table></div></section>;
      case 'payments':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PAYMENTS AND TRANSACTIONS</p><h2>Financial records</h2><p className="muted">Verify payment status, reference IDs, and pending refunds or failures.</p></div></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Provider</th><th>Status</th><th>Amount</th></tr></thead><tbody>{(data.payments || []).map((payment) => <tr key={payment.id}><td>{payment.reference}</td><td>{payment.provider}</td><td>{payment.status}</td><td>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: payment.currency || 'ETB', maximumFractionDigits: 0 }).format(payment.amount || 0)}</td></tr>)}</tbody></table></div></section>;
      case 'messages':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">MESSAGES</p><h2>Provider conversations</h2><p className="muted">Access only the messages tied to your bookings, events, and quotations.</p></div></div><div className="list-stack">{(data.messages || []).map((message) => <div key={message.id} className="list-card"><div><strong>{message.sender}</strong><small>{message.body}</small></div><span className="pill active">{message.read ? 'Read' : 'Unread'}</span></div>)}</div></section>;
      case 'reviews':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">REVIEWS AND RATINGS</p><h2>Your feedback</h2><p className="muted">Submit and review feedback for eligible completed services.</p></div></div><div className="list-stack">{(data.reviews || []).map((review) => <div key={review.id} className="list-card"><div><strong>{review.vendorId}</strong><small>{'★'.repeat(review.rating)} {review.comment}</small></div><span className="pill active">{review.status}</span></div>)}</div></section>;
      case 'notifications':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">NOTIFICATIONS</p><h2>Important updates</h2><p className="muted">Stay current with booking changes, quotations, and payment updates.</p></div></div><div className="list-stack">{(data.notifications || []).map((notification) => <div key={notification.id} className="list-card"><div><strong>{notification.title}</strong><small>{notification.message}</small></div><span className="pill pending">{notification.read ? 'Read' : 'New'}</span></div>)}</div></section>;
      case 'profile':
        return <section className="organizer-shell"><div className="page-heading"><div><p className="eyebrow">PROFILE</p><h2>Personal account</h2><p className="muted">Maintain your details and notification preferences securely.</p></div></div><div className="panel profile-panel"><ProfilePhotoDisplay user={user}/><div><h3>{user.name || user.full_name}</h3><p className="muted">{user.email}</p><p>{t('providerDashboard')}</p></div></div><div className="panel" style={{ padding: '20px' }}><div className="field"><span>Full name</span><input value={data.profile?.fullName || ''} readOnly /></div><div className="field"><span>Email</span><input value={data.profile?.email || ''} readOnly /></div><div className="field"><span>Phone</span><input value={data.profile?.phone || ''} readOnly /></div></div></section>;
      case 'logout':
        onLogout();
        return null;
      default:
        return <div className="alert warning">This customer module is ready for expansion.</div>;
    }
  };

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 800px)').matches) setSidebarOpen((current) => !current);
    else setSidebarCollapsed((current) => !current);
  }

  return <div className={`app-shell dashboard-role-shell customer-dashboard-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}><DashboardSidebar roleTitle={t('customerDashboard').toUpperCase()} groups={customerMenu} activePage={getCustomerDashboardMainMenuItem(slug)} onNavigate={navigateCustomerView} collapsed={sidebarCollapsed} mobileOpen={sidebarOpen} onCloseMobile={() => setSidebarOpen(false)} language={language} user={user} customerUser={user} onLogout={onLogout} flat/><div className={`mobile-scrim ${sidebarOpen ? 'visible' : ''}`} onClick={() => setSidebarOpen(false)}/><main className="main-area"><DashboardHeader user={user} isCustomer onCustomerSearch={searchCustomerDiscover} onNavigate={navigateCustomerView} onLogout={onLogout} onToggleSidebar={toggleSidebar} onUserChange={onUserChange} sidebarExpanded={window.matchMedia('(max-width: 800px)').matches ? sidebarOpen : !sidebarCollapsed}/><div className="content">{renderSection()}</div><footer className="footer">{t('customerPortal')} <span>•</span> {t('personalRecordsOnly')}</footer></main></div>;
}

function ProviderEventsWorkspace({ user, activeView, onViewChange, onUserChange }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const dashboardView = activeView;
  const setDashboardView = useCallback((view, eventId) => onViewChange('events', view, eventId), [onViewChange]);
  const [overview, setOverview] = useState(null);
  const [events, setEvents] = useState([]);
  const [vendors, setProviders] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [error, setError] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (dashboardView !== 'overview') {
      setLoading(false);
      setError('');
      setDetailsLoading(false);
      return () => controller.abort();
    }

    async function load() {
      try {
        setLoading(true);
        setError('');
        setDetailsError('');
        setDetailsLoading(true);
        setEvents([]);
        setProviders([]);
        setBookings([]);
        const owner = user.id == null ? null : `provider:${user.id}`;
        const overviewRequests = createProviderEventDashboardOverviewRequests(
          api,
          owner,
          controller.signal,
          requestDashboardData,
        );
        const overviewResponse = await overviewRequests.overview;
        if (controller.signal.aborted) return;
        setOverview(overviewResponse.data);
        setLoading(false);

        const secondaryResults = await overviewRequests.secondary;
        if (controller.signal.aborted) return;
        const failures = [];
        if (secondaryResults[0].status === 'fulfilled') setEvents(secondaryResults[0].value.data || []);
        else failures.push(secondaryResults[0].reason?.message || 'Events could not be loaded.');
        if (secondaryResults[1].status === 'fulfilled') setProviders(secondaryResults[1].value.data || []);
        else failures.push(secondaryResults[1].reason?.message || 'Recommended vendors could not be loaded.');
        if (secondaryResults[2].status === 'fulfilled') setBookings(secondaryResults[2].value.data || []);
        else failures.push(secondaryResults[2].reason?.message || 'Bookings could not be loaded.');
        if (failures.length) setDetailsError(failures.join(' '));
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setDetailsLoading(false);
        }
      }
    }
    load();
    return () => controller.abort();
  }, [retryCount, dashboardView, user.id]);

  function renderDashboard(content) {
    return content;
  }

  if (dashboardView === 'overview' && error) return renderDashboard(<section className="dashboard-error" role="alert"><div className="alert error">{translateText(error, language)}</div><button className="button" type="button" onClick={() => setRetryCount((count) => count + 1)}>Retry dashboard</button></section>);
  if (dashboardView === 'overview' && (loading || !overview)) return renderDashboard(<div className="loading"><span className="spinner"/>{t('loading')}</div>);

  const profileContent = dashboardView === 'settings' ? <DashboardSettings user={user}/> : null;
  const eventManagerContent = ['events', 'create-event'].includes(dashboardView)
    ? <ProviderEventWorkspace
      view={dashboardView}
      api={api}
      user={user}
      onNavigate={setDashboardView}
      onUserChange={onUserChange}
      initialEventId={new URLSearchParams(window.location.search).get('eventId')}
    />
    : null;
  const workspaceContent = dashboardView !== 'overview' && !['events', 'create-event', 'settings'].includes(dashboardView)
    ? <ProviderEventWorkspace view={dashboardView} api={api} user={user} onNavigate={setDashboardView} onUserChange={onUserChange}/>
    : null;
  if (dashboardView !== 'overview') {
    return renderDashboard(profileContent || eventManagerContent || workspaceContent);
  }

  const derivedSummary = summarizeProviderEventDashboard(events, bookings);
  const summary = {
    totalEvents: overview.totalEvents ?? derivedSummary.totalEvents,
    upcomingCount: overview.upcomingEvents ?? derivedSummary.upcomingCount,
    ongoingCount: overview.ongoingEvents ?? derivedSummary.ongoingCount,
    totalBudget: overview.budget?.allocated ?? derivedSummary.totalBudget,
  };
  const upcomingEvents = derivedSummary.upcomingEvents.slice(0, 3);
  const activeBookings = bookings.filter((booking) => ['pending', 'confirmed', 'accepted', 'under_review'].includes(String(booking.status).toLowerCase()));

  return renderDashboard(profileContent || eventManagerContent || workspaceContent || <section className="organizer-shell"><div className="welcome"><div><p className="eyebrow">{t('providerDashboard')}</p><h2>{t('customerWelcome')}, {user.name || user.full_name || 'Provider'}</h2><p className="muted">{t('secureProviderAccess')}</p></div></div>
    {detailsError && <div className="alert error" role="alert">{translateText(detailsError, language)} <button className="text-action" type="button" onClick={() => setRetryCount((count) => count + 1)}>Retry dashboard</button></div>}
    <div className="metric-grid">
      <article className="metric-card"><p>{t('activeEvents')}</p><strong>{summary.totalEvents}</strong><span>{summary.upcomingCount} {t('upcoming')} · {summary.ongoingCount} ongoing</span></article>
      <article className="metric-card"><p>{t('vendorMatches')}</p><strong>{detailsLoading ? '—' : vendors.length}</strong><span>{detailsLoading ? t('loading') : t('verifiedRanked')}</span></article>
      <article className="metric-card"><p>{t('budgetAllocated')}</p><strong>{new Intl.NumberFormat('en-ET', { style: 'currency', currency: 'ETB', maximumFractionDigits: 0 }).format(summary.totalBudget)}</strong><span>{t('currentPlans')}</span></article>
      <article className="metric-card"><p>{t('bookingsInMotion')}</p><strong>{detailsLoading ? '—' : activeBookings.length}</strong><span>{detailsLoading ? t('loading') : `${bookings.length} ${t('totalTracked')}`}</span></article>
    </div>
    <div className="two-column-layout">
      <article className="panel">
        <div className="panel-header"><h3>{t('eventPipeline')}</h3><button className="button secondary small" onClick={() => setDashboardView('events')}>{t('createEvent')}</button></div>
        <div className="list-stack">
          {upcomingEvents.length ? upcomingEvents.map((event) => <div key={event.id} className="list-card"><div><strong>{event.title}</strong><small>{event.type} • {formatEventDate(event.startDate || event.date, language)}</small></div><span className="pill active">{t('eventPlanned')}</span></div>) : detailsLoading ? <div className="empty panel" role="status">{t('loading')}</div> : <div className="empty panel"><strong>{t('noUpcomingEvents')}</strong><span>{t('draftEventPrompt')}</span></div>}
        </div>
      </article>
      <article className="panel">
        <div className="panel-header"><h3>{t('recommendedProviders')}</h3><button className="button secondary small" type="button" onClick={() => setDashboardView('vendors')}>{t('browseAll')}</button></div>
        <div className="list-stack">
          {detailsLoading && !vendors.length ? <div className="empty panel" role="status">{t('loading')}</div> : vendors.slice(0, 4).map((vendor) => <div key={vendor.id} className="list-card"><div><strong>{vendor.name}</strong><small>{vendor.category} • {vendor.city}</small></div><span className="pill success">{vendor.rating?.toFixed ? `${vendor.rating.toFixed(1)}★` : 'Top rated'}</span></div>)}
        </div>
      </article>
    </div>
    <div className="two-column-layout">
      <article className="panel">
        <div className="panel-header"><h3>{t('bookingTracker')}</h3></div>
        <div className="list-stack">
          {detailsLoading && !bookings.length ? <div className="empty panel" role="status">{t('loading')}</div> : bookings.map((booking) => <div key={booking.id} className="list-card compact"><div><strong>{booking.serviceTitle || booking.title}</strong><small>{booking.status}</small></div><span>{booking.quotedAmount ? new Intl.NumberFormat('en-ET', { style:'currency', currency: booking.currency || 'ETB', maximumFractionDigits: 0 }).format(booking.quotedAmount) : '—'}</span></div>)}
        </div>
      </article>
      <article className="panel">
        <div className="panel-header"><h3>{t('budgetSnapshot')}</h3></div>
        <div className="budget-stack">
          <div className="report-row"><span>Allocated budget</span><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits: 0 }).format(summary.totalBudget)}</strong></div>
          <div className="report-row"><span>Planned expenses</span><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits: 0 }).format(overview.budget?.plannedExpenses || 0)}</strong></div>
          <div className="report-row"><span>Actual expenses</span><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits: 0 }).format(overview.budget?.actualExpenses || 0)}</strong></div>
          <div className="report-row"><span>Remaining budget</span><strong>{new Intl.NumberFormat('en-ET', { style:'currency', currency:'ETB', maximumFractionDigits: 0 }).format(overview.budget?.remaining ?? summary.totalBudget)}</strong></div>
        </div>
      </article>
    </div>
  </section>);
}

function ProviderSectionNavigation({ section, language }) {
  if (!section || !section.items.length) return null;
  return <section className="provider-section-navigation" aria-label={translate(section.labelKey, language)}>
    <h2 className="provider-section-heading">{translate(section.labelKey, language)}</h2>
  </section>;
}

function ProviderDashboard({ user, onLogout, onUserChange, onNavigatePublic }) {
  const language = useLanguage();
  const parameters = new URLSearchParams(window.location.search);
  const isNewPostRoute = window.location.pathname === '/provider/new-post';
  const requestedView = isNewPostRoute ? 'posts' : parameters.get('view');
  const eventViews = useMemo(() => new Set([
    'overview', 'events', 'create-event', 'calendar', 'vendors', 'services', 'favorites', 'bookings',
    'saved-services', 'quotations', 'budget', 'coordination', 'guests', 'messages', 'notifications',
    'reports', 'profile', 'settings', 'posts', 'support',
  ]), []);
  const serviceViews = useMemo(() => new Set([
    'overview', 'profile', 'verification', 'services', 'add-edit-services', 'categories',
    'pricing', 'availability', 'requests', 'confirmed', 'history', 'coordination',
    'quotations', 'payments', 'messages', 'reviews', 'notifications', 'reports', 'settings',
    'account', 'posts', 'customers', 'support', 'products', 'product-requests',
    'product-orders', 'product-payments',
  ]), []);
  const hasEventCapability = Boolean(user.providerCapabilities?.events);
  const hasServiceCapability = Boolean(user.providerCapabilities?.services);
  const fallbackWorkspace = hasEventCapability ? 'events' : 'services';
  const requestedWorkspace = parameters.get('workspace');
  const initialWorkspace = isNewPostRoute
    ? fallbackWorkspace
    : requestedWorkspace === 'services' && hasServiceCapability
    ? 'services'
    : requestedWorkspace === 'events' && hasEventCapability
      ? 'events'
      : requestedView === 'account' && hasServiceCapability
        ? 'services'
        : fallbackWorkspace;
  const requestedViews = initialWorkspace === 'services' ? serviceViews : eventViews;
  const [selection, setSelection] = useState({
    workspace: initialWorkspace,
    view: requestedViews.has(requestedView) ? requestedView : 'overview',
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [unavailableSection, setUnavailableSection] = useState('');
  const workspace = selection.workspace;
  const view = selection.view;
  const iconMap = {
    LayoutDashboard, CalendarDays, CalendarRange, Search, Bookmark, Users, BookOpen, PlusSquare,
    Building2, BadgeCheck, BriefcaseBusiness, Package, Tags, CalendarCheck, Inbox,
    CircleCheck, History, FileText, WalletCards, Calculator, MessagesSquare,
    Bell, Star, ChartNoAxesCombined, UserRound, UserRoundCog, Settings, LifeBuoy,
  };
  const availableProviderItems = getAuthorizedProviderNavigationItems(user);
  const canViewProviderEvents = availableProviderItems.some((item) =>
    item.workspace === 'events' && item.permission === 'events.view_own');
  const canViewProviderPayments = availableProviderItems.some((item) =>
    item.permission === 'payments.view_own');
  const providerSections = PROVIDER_DASHBOARD_SECTIONS.map((section) => ({
    ...section,
    items: section.itemKeys
      .map((itemKey) => availableProviderItems.find((item) => item.key === itemKey))
      .filter(Boolean),
  }));
  const groups = providerSections.map((section) => ({
    id: section.id,
    label: '',
    items: [[section.id, section.labelKey, iconMap[section.icon] || LayoutDashboard]],
  }));

  const navigateProviderView = useCallback((nextWorkspace, nextView, eventId = null) => {
    const targetWorkspace = nextView === 'posts'
      ? (hasServiceCapability ? 'services' : hasEventCapability ? 'events' : 'services')
      : nextWorkspace;
    const allowedViews = targetWorkspace === 'events' ? eventViews : serviceViews;
    if ((nextView !== 'posts' && targetWorkspace === 'events' && !hasEventCapability)
      || (nextView !== 'posts' && targetWorkspace === 'services' && !hasServiceCapability)
      || !allowedViews.has(nextView)) return;
    setUnavailableSection('');
    setSelection({ workspace: targetWorkspace, view: nextView });
    const item = providerNavigationFlat().find((entry) =>
      entry.workspace === targetWorkspace && entry.view === nextView);
    const target = nextView === 'posts'
      ? '/provider/new-post'
      : item?.route || `/provider/dashboard?workspace=${targetWorkspace}&view=${nextView}`;
    const targetWithEvent = eventId == null
      ? target
      : `${target}${target.includes('?') ? '&' : '?'}eventId=${encodeURIComponent(eventId)}`;
    window.history.pushState({}, '', targetWithEvent);
  }, [eventViews, hasEventCapability, hasServiceCapability, serviceViews]);

  function syncProviderDashboardRoute() {
    const params = new URLSearchParams(window.location.search);
    const nextWorkspaceParam = params.get('workspace');
    const nextView = window.location.pathname === '/provider/new-post' ? 'posts' : params.get('view');
    const nextWorkspace = window.location.pathname === '/provider/new-post'
      ? fallbackWorkspace
      : nextWorkspaceParam === 'services' && hasServiceCapability
      ? 'services'
      : nextWorkspaceParam === 'events' && hasEventCapability
        ? 'events'
        : nextView === 'account' && hasServiceCapability
          ? 'services'
          : fallbackWorkspace;
    const allowedViews = nextWorkspace === 'services' ? serviceViews : eventViews;
    setUnavailableSection('');
    setSelection({ workspace: nextWorkspace, view: allowedViews.has(nextView) ? nextView : 'overview' });
  }

  useEffect(() => {
    window.addEventListener('popstate', syncProviderDashboardRoute);
    return () => window.removeEventListener('popstate', syncProviderDashboardRoute);
  }, [eventViews, fallbackWorkspace, hasEventCapability, hasServiceCapability, serviceViews]);

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 760px)').matches) setSidebarOpen((current) => !current);
    else setSidebarCollapsed((current) => !current);
  }

  function handleSidebarNavigation(sectionId) {
    const financeDestinations = {
      'provider-finance-dashboard': { tab: 'overview', status: '' },
      'provider-finance-transactions': { tab: 'transactions', status: '' },
      'provider-finance-revenue': { tab: 'revenue', status: '' },
      'provider-finance-refunds': { tab: 'refunds', status: '' },
      'provider-finance-commissions': { tab: 'commissions', status: '' },
      'provider-finance-payouts': { tab: 'payouts', status: '' },
      'provider-finance-business': { tab: 'business', status: '' },
    };
    if (financeDestinations[sectionId]) {
      navigateProviderView('services', 'payments');
      const { tab } = financeDestinations[sectionId];
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
      return;
    }
    const section = providerSections.find((entry) => entry.id === sectionId);
    if (!section) return;
    if (section.externalPath) {
      onNavigatePublic(section.externalPath);
      return;
    }
    if (section.id === 'provider-section-dashboard') {
      const targetWorkspace = hasEventCapability ? 'events' : hasServiceCapability ? 'services' : null;
      if (!targetWorkspace) {
        setUnavailableSection(section.id);
        return;
      }
      navigateProviderView(targetWorkspace, 'overview');
      return;
    }
    if (section.id === 'provider-section-support') {
      const targetWorkspace = hasServiceCapability ? 'services' : hasEventCapability ? 'events' : null;
      if (!targetWorkspace) {
        setUnavailableSection(section.id);
        return;
      }
      navigateProviderView(targetWorkspace, 'support');
      return;
    }
    const item = section.items.find((entry) => entry.key === section.defaultItemKey) || section.items[0];
    if (!item) {
      setUnavailableSection(section.id);
      return;
    }
    navigateProviderView(item.workspace, item.view);
  }

  function handleHeaderNavigation(nextView) {
    const availableViews = workspace === 'events' ? eventViews : serviceViews;
    const workspaceView = workspace === 'services'
      ? nextView === 'profile' ? 'account' : nextView === 'bookings' ? 'requests' : nextView
      : nextView;
    if (availableViews.has(workspaceView)) {
      navigateProviderView(workspace, workspaceView);
      return;
    }
    if (hasEventCapability && eventViews.has(nextView)) navigateProviderView('events', nextView);
    else if (hasServiceCapability && serviceViews.has(nextView)) navigateProviderView('services', nextView);
  }

  function handleProviderModuleSearch(query) {
    const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
    const item = availableProviderItems.find((entry) => [
      translate(entry.labelKey, language),
      entry.key,
      entry.workspace,
      entry.view,
    ].join(' ').toLocaleLowerCase().includes(normalizedQuery));
    if (!item) return false;
    const targetWorkspace = item.key === 'provider-overview' ? fallbackWorkspace : item.workspace;
    navigateProviderView(targetWorkspace, item.view);
    return true;
  }

  const activeItem = availableProviderItems.find((item) =>
    item.workspace === workspace && item.view === view)
    || (view === 'posts' ? availableProviderItems.find((item) => item.view === view) : null);
  const activeProviderSection = providerSections.find((section) => section.id === unavailableSection)
    || providerSections.find((section) => section.id === getProviderDashboardSectionId(workspace, view));
  const providerAccountViewGuard = !(workspace === 'services' && ['profile', 'verification', 'account'].includes(view));
  const isProviderBusinessView = workspace === 'services' && ['profile', 'verification', 'account'].includes(view);
  const content = unavailableSection
    ? <div className="alert warning" role="status">{translate('providerSectionNoAccess', language)}</div>
    : view === 'posts'
    ? <ProviderPostsManagement
      providerName={user?.full_name || user?.name || ''}
      onNavigate={() => navigateProviderView(fallbackWorkspace, 'overview')}
    />
    : workspace === 'services' && ['profile', 'verification'].includes(view)
    ? <ProviderBusinessManagement
      initialTab={view === 'verification' ? 'verification' : 'profile'}
      onNavigate={(nextView) => navigateProviderView('services', nextView)}
    />
    : view === 'overview'
    ? <ProviderDashboardOverview
      user={user}
      hasServiceCapability={hasServiceCapability}
      hasEventCapability={hasEventCapability}
      authorizedItemKeys={availableProviderItems.map((item) => item.key)}
      onNavigate={navigateProviderView}
      onNavigatePublic={onNavigatePublic}
    />
    : view === 'reports'
    ? <ProviderReports
      api={api}
      user={user}
      onNavigate={navigateProviderView}
    />
    : workspace === 'services' && view === 'customers'
    ? <ProviderCustomerManagement
      api={api}
      canMessage={availableProviderItems.some((item) => item.permission === 'messages.view')}
      canViewPayments={availableProviderItems.some((item) => item.permission === 'payments.view_own')}
      onNavigate={(nextView) => navigateProviderView('services', nextView)}
    />
    : view === 'support'
    ? <ProviderSupportWorkspace mode="provider"/>
    : workspace === 'services' && view === 'requests'
    ? <ProviderBookingManagement
      onNavigate={(nextView) => navigateProviderView('services', nextView)}
    />
    : workspace === 'services' && ['products', 'product-requests', 'product-orders', 'product-payments'].includes(view)
    ? <ProviderProductMarketplace api={api} view={view}/>
    : workspace === 'events' && view === 'calendar' && !canViewProviderEvents
    ? <div className="alert warning" role="status">{translate('providerSectionNoAccess', language)}</div>
    : workspace === 'services' && view === 'payments' && !canViewProviderPayments
    ? <div className="alert warning" role="status">{translate('providerSectionNoAccess', language)}</div>
    : !hasEventCapability && !hasServiceCapability
    ? <div className="alert warning">{translate('providerNoCapabilities', language)}</div>
    : workspace === 'services' && ['confirmed', 'history', 'quotations'].includes(view)
    ? <ProviderServicesWorkspace
      user={user}
      onLogout={onLogout}
      onUserChange={onUserChange}
      activeView={view}
      onViewChange={navigateProviderView}
    />
    : workspace === 'services'
      ? <ProviderServicesWorkspace
        user={user}
        onLogout={onLogout}
        onUserChange={onUserChange}
        activeView={view}
        onViewChange={navigateProviderView}
      />
      : <ProviderEventsWorkspace
        user={user}
        onUserChange={onUserChange}
        activeView={view}
        onViewChange={navigateProviderView}
      />;

  return <div className={`app-shell dashboard-role-shell provider-dashboard-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
    <DashboardSidebar
      roleTitle="PROVIDER DASHBOARD"
      groups={groups}
      activePage={unavailableSection || getProviderDashboardSectionId(workspace, view)}
      onNavigate={handleSidebarNavigation}
      collapsed={sidebarCollapsed}
      mobileOpen={sidebarOpen}
      onCloseMobile={() => setSidebarOpen(false)}
      language={language}
      providerUser={user}
      onLogout={onLogout}
      flat
    />
    <div className={`mobile-scrim ${sidebarOpen ? 'visible' : ''}`} onClick={() => setSidebarOpen(false)}/>
    <main className="main-area">
      <DashboardHeader
        user={user}
        isProvider
        providerWorkspace={workspace}
        onNavigate={handleHeaderNavigation}
        onProviderSearch={handleProviderModuleSearch}
        onLogout={onLogout}
        onToggleSidebar={toggleSidebar}
        onUserChange={onUserChange}
        sidebarExpanded={window.matchMedia('(max-width: 760px)').matches ? sidebarOpen : !sidebarCollapsed}
      />
      <div className="content">
        {!unavailableSection && !(workspace === 'services' && ['profile', 'verification', 'account', 'customers'].includes(view)) && !(workspace === 'services' && view === 'requests') && <ProviderSectionNavigation
          section={activeProviderSection}
          language={language}
        />}
        {content}
      </div>
      <footer className="footer">{translate('providerDashboard', language)}</footer>
    </main>
  </div>;
}

function Overview({ onNavigate, authSessionState }) {
  return <AdminDashboardOverview onNavigate={onNavigate} authSessionState={authSessionState}/>;
}

function AdminServiceCategories() {
  const [data, setData] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState('display_order');
  const [sortDirection, setSortDirection] = useState('asc');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [removeImage, setRemoveImage] = useState(false);
  const [fileError, setFileError] = useState('');
  const [formError, setFormError] = useState('');
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');

  const load = useCallback(async (requestedPage = 1) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(requestedPage),
        pageSize: String(pagination.pageSize),
        sortBy,
        sortDirection,
      });
      if (search) params.set('q', search);
      if (status) params.set('status', status);
      const result = await api(`/admin/categories?${params}`);
      setData(result.data);
      setPagination(result.pagination);
      setPage(requestedPage);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setLoading(false);
    }
  }, [pagination.pageSize, search, sortBy, sortDirection, status]);

  useEffect(() => { void load(1); }, [load]);
  useEffect(() => () => {
    if (imagePreview.startsWith('blob:')) URL.revokeObjectURL(imagePreview);
  }, [imagePreview]);

  function closeModal() {
    setModal(null);
    setImageFile(null);
    setImagePreview('');
    setRemoveImage(false);
    setFileError('');
    setFormError('');
  }

  function startCreate() {
    setForm({ name: '', description: '', display_order: '0' });
    setImageFile(null);
    setImagePreview('');
    setRemoveImage(false);
    setFileError('');
    setFormError('');
    setModal({ kind: 'create' });
  }

  function startEdit(category) {
    setForm({
      name: category.name || '',
      description: category.description || '',
      display_order: String(category.display_order ?? 0),
    });
    setImageFile(null);
    setImagePreview('');
    setRemoveImage(false);
    setFileError('');
    setFormError('');
    setModal({ kind: 'edit', row: category });
  }

  function chooseImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setFileError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setImageFile(null);
      setImagePreview('');
      setFileError('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setImageFile(null);
      setImagePreview('');
      setFileError('Category images must be greater than 0 bytes and 5 MB or smaller.');
      return;
    }
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setRemoveImage(false);
  }

  async function submitCategory(event) {
    event.preventDefault();
    const categoryNameError = validateCategoryName(form.name);
    if (categoryNameError) {
      setFormError(categoryNameError);
      return;
    }
    if (fileError) return;
    setBusy(true);
    setError('');
    setFormError('');
    setNotice('');
    let savedId;
    try {
      const payload = {
        name: form.name,
        description: form.description,
        display_order: Number(form.display_order),
      };
      if (modal.kind === 'create') {
        const result = await api('/admin/categories', { method: 'POST', body: JSON.stringify(payload) });
        savedId = result.data.id;
      } else {
        savedId = modal.row.id;
        await api(`/admin/categories/${savedId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }

      try {
        if (imageFile) {
          await api(`/admin/categories/${savedId}/image`, {
            method: 'PUT',
            body: imageFile,
            headers: { 'Content-Type': imageFile.type },
          });
        } else if (removeImage && modal.row?.image) {
          await api(`/admin/categories/${savedId}/image`, { method: 'DELETE' });
        }
      } catch (imageIssue) {
        setNotice(`Category details were saved, but the image change failed: ${imageIssue.message}`);
        closeModal();
        await load(page);
        return;
      }

      setNotice(modal.kind === 'create' ? 'Category created.' : 'Category updated.');
      closeModal();
      await load(page);
    } catch (issue) {
      setFormError(issue.response?.data?.details?.find((detail) => detail.field === 'name')?.message
        || issue.response?.data?.error
        || issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(category) {
    const activating = !category.is_active;
    const message = activating
      ? `Activate “${category.name}”?`
      : `Deactivate “${category.name}”? ${category.service_count} associated service(s) will remain assigned but the category will be hidden from public browsing and new selections.`;
    if (!window.confirm(translateText(message))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/categories/${category.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: activating }),
      });
      setNotice(`Category ${activating ? 'activated' : 'deactivated'}.`);
      await load(page);
    } catch (issue) {
      setError(issue.message);
    } finally {
      setBusy(false);
    }
  }

  async function showHistory(category) {
    setHistory([]);
    setHistoryError('');
    setModal({ kind: 'history', row: category });
    try {
      const result = await api(`/admin/categories/${category.id}/history?pageSize=50`);
      setHistory(result.data);
    } catch (issue) {
      setHistoryError(issue.message);
    }
  }

  const title = modal?.kind === 'create' ? 'Create category' : `Edit ${modal?.row?.name || 'category'}`;
  const shownImage = imagePreview || (!removeImage && modal?.row?.image ? resolveApiAssetUrl(modal.row.image) : '');

  return (
    <section>
      <div className="page-heading">
        <div>
          <p className="eyebrow">SYSTEM CONTROL</p>
          <h2>Categories</h2>
          <p className="muted">Manage the shared categories used by customer browsing and vendor service forms.</p>
        </div>
        <button className="button" type="button" onClick={startCreate}>Create category</button>
      </div>
      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      <div className="toolbar">
        <form className="search-box" onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); }}>
          <Search size={17} />
          <input aria-label="Search categories" placeholder="Search name or description" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="submit">Search</button>
        </form>
        <select className="filter-select" aria-label="Filter category status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <select className="filter-select" aria-label="Sort categories" value={`${sortBy}:${sortDirection}`} onChange={(event) => {
          const [nextSort, nextDirection] = event.target.value.split(':');
          setSortBy(nextSort);
          setSortDirection(nextDirection);
        }}>
          <option value="display_order:asc">Display order</option>
          <option value="name:asc">Name A“Z</option>
          <option value="name:desc">Name Z“A</option>
          <option value="service_count:desc">Most services</option>
          <option value="created_at:desc">Newest first</option>
        </select>
        <span className="result-count">{pagination.total} categories</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Image</th><th>Name</th><th>Description</th><th>Display order</th><th>Services</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="7"><div className="loading"><span className="spinner" />Loading categories</div></td></tr>
            ) : data.length === 0 ? (
              <tr><td colSpan="7"><div className="empty"><strong>No categories found</strong><span>Try a different search or create a category.</span></div></td></tr>
            ) : data.map((category) => (
              <tr key={category.id}>
                <td>{category.image ? <img className="category-admin-thumbnail" src={resolveApiAssetUrl(category.image)} alt="" /> : <span className="category-admin-thumbnail category-admin-thumbnail-empty">—</span>}</td>
                <td><strong>{category.name}</strong></td>
                <td title={category.description || ''}><span className="cell-value">{category.description || '—'}</span></td>
                <td>{category.display_order}</td>
                <td>{category.service_count}</td>
                <td><span className={`pill ${category.is_active ? 'active' : 'inactive'}`}>{category.is_active ? 'Active' : 'Inactive'}</span></td>
                <td><div className="row-actions">
                  <button className="text-action" type="button" disabled={busy} onClick={() => startEdit(category)}>Edit</button>
                  <button className={`text-action ${category.is_active ? 'subtle-danger' : ''}`} type="button" disabled={busy} onClick={() => void toggleStatus(category)}>{category.is_active ? 'Deactivate' : 'Activate'}</button>
                  <button className="text-action" type="button" disabled={busy} onClick={() => void showHistory(category)}>History</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pagination">
        <span>Showing {data.length ? ((page - 1) * pagination.pageSize) + 1 : 0}“{Math.min(page * pagination.pageSize, pagination.total)} of {pagination.total}</span>
        <div>
          <button className="icon-button" type="button" disabled={page <= 1 || loading} onClick={() => void load(page - 1)} aria-label="Previous category page"><ChevronLeft size={18} /></button>
          <span>Page {page} of {Math.max(1, Math.ceil(pagination.total / pagination.pageSize))}</span>
          <button className="icon-button" type="button" disabled={page * pagination.pageSize >= pagination.total || loading} onClick={() => void load(page + 1)} aria-label="Next category page"><ChevronRight size={18} /></button>
        </div>
      </div>
      {modal?.kind === 'history' ? (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setModal(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="category-history-title">
            <div className="modal-head"><h2 id="category-history-title">Category history: {modal.row.name}</h2><button className="icon-button" type="button" onClick={() => setModal(null)} aria-label="Close"><X size={18} /></button></div>
            <div className="modal-body">
              {historyError ? <div className="alert error" role="alert">{historyError}</div> : history.length ? history.map((entry) => {
                let details = entry.details;
                if (typeof details === 'string') {
                  try { details = JSON.parse(details); } catch { details = { raw: details }; }
                }
                return <article className="category-history-entry" key={entry.id}>
                  <div><strong>{String(entry.action).replaceAll('_', ' ')}</strong><span>{entry.created_at ? new Date(entry.created_at).toLocaleString() : '—'} · Actor #{entry.actor_id}</span></div>
                  <pre>{JSON.stringify(details, null, 2)}</pre>
                </article>;
              }) : <div className="empty"><strong>No category changes recorded yet</strong></div>}
            </div>
            <div className="modal-foot"><button className="button secondary" type="button" onClick={() => setModal(null)}>Close</button></div>
          </section>
        </div>
      ) : modal && (
        <Modal title={title} onClose={closeModal} onSubmit={submitCategory} busy={busy}>
          {formError && <div className="alert error" id="category-name-error" role="alert">{formError}</div>}
          <label className="field"><span>Category name</span><input required minLength={3} maxLength={60} aria-invalid={Boolean(formError)} aria-describedby={formError ? 'category-name-error' : undefined} value={form.name || ''} onChange={(event) => { setForm((current) => ({ ...current, name: event.target.value })); setFormError(validateCategoryName(event.target.value)); }} /></label>
          <label className="field"><span>Description</span><textarea maxLength={500} value={form.description || ''} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></label>
          <label className="field"><span>Display order</span><input type="number" min="0" max="100000" step="1" required value={form.display_order ?? '0'} onChange={(event) => setForm((current) => ({ ...current, display_order: event.target.value }))} /></label>
          <div className="field">
            <span>Category image</span>
            {shownImage && <img className="category-admin-preview" src={shownImage} alt="Category preview" />}
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseImage} aria-label="Upload category image" />
            <small className="muted">JPG, PNG, or WebP; maximum 5 MB.</small>
            {modal.kind === 'edit' && modal.row.image && <button className="text-action subtle-danger" type="button" onClick={() => { setImageFile(null); setImagePreview(''); setRemoveImage((current) => !current); setFileError(''); }}>{removeImage ? 'Keep current image' : 'Remove image'}</button>}
            {fileError && <small className="profile-photo-message error" role="alert">{fileError}</small>}
          </div>
        </Modal>
      )}
    </section>
  );
}

function GenericDataPage({slug,user,onUserChange}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const config = modules[slug] || {
    title: slug === 'profile' ? 'Profile' : slug === 'settings' ? 'System Settings' : slug === 'reports' ? 'Reports and Analytics' : 'Administration',
    endpoint: slug === 'settings' ? 'settings' : slug === 'profile' ? 'profile' : slug === 'reports' ? 'reports/summary' : 'users',
    columns: [],
    readonly: true,
    actions: [],
  };
  const [data,setData]=useState([]); const [pagination,setPagination]=useState({page:1,pageSize:20,total:0});
  const [loading,setLoading]=useState(true); const [error,setError]=useState(''); const [notice,setNotice]=useState(''); const [query,setQuery]=useState(''); const [search,setSearch]=useState(''); const [status,setStatus]=useState(''); const [inquiryType,setInquiryType]=useState(''); const [archived,setArchived]=useState('active'); const [modal,setModal]=useState(null); const [busy,setBusy]=useState(false); const [form,setForm]=useState({}); const [roleRows,setRoleRows]=useState([]);
  const [profilePhotoFile,setProfilePhotoFile]=useState(null); const [profilePhotoPreview,setProfilePhotoPreview]=useState(''); const [profilePhotoError,setProfilePhotoError]=useState(''); const [profilePhotoRemoved,setProfilePhotoRemoved]=useState(false); const profilePhotoInputRef=useRef(null);
  useEffect(()=>()=>{if(profilePhotoPreview)URL.revokeObjectURL(profilePhotoPreview);},[profilePhotoPreview]);
  const statuses={users:['active','suspended','pending'],roles:['active','inactive'],categories:['active','inactive'],vendors:['pending','verified','rejected'],events:['draft','active','booked','in_progress','completed','cancelled'],bookings:['requested','quoted','accepted','rejected','cancelled','completed','under_review'],'package-requests':['new','reviewed','replied','closed'],reviews:['published','hidden','flagged'],complaints:['open','investigating','resolved','dismissed'],messages:['new','reviewed','in_progress','replied','resolved','closed'],notifications:['queued','sent','failed','read']}[slug]||[];
  const statusLabel=(value)=>slug==='messages'?({new:'New',reviewed:'Read',in_progress:'In Progress',replied:'Replied',resolved:'Resolved',closed:'Closed'}[value]||value):translateText(value,language);
  const load=useCallback(async(page=1)=>{setLoading(true);setError('');try{const params=new URLSearchParams({page:String(page),pageSize:String(pagination.pageSize)});if(search)params.set('q',search);if(status)params.set('status',slug==='roles'||slug==='categories'?(status==='active'?'1':'0'):status);if(inquiryType)params.set('inquiry_type',inquiryType);if(slug==='messages')params.set('archived',archived);const result=await api(`/admin/${config.endpoint}?${params}`);setData(result.data);setPagination(result.pagination);}catch(issue){setError(issue.message);}finally{setLoading(false);}},[archived,config.endpoint,inquiryType,pagination.pageSize,search,status,slug]);
  useEffect(()=>{if(slug==='profile'){setLoading(false);return;}if(slug==='messages'&&DEMO_AUTH_ENABLED){setLoading(false);setError('Contact message management requires a connected administrator API and is unavailable in demo mode.');return;}load(1);},[load,slug]);
  useEffect(()=>{if(slug==='users')api('/admin/roles?pageSize=100').then((r)=>setRoleRows(r.data.filter((x)=>x.is_active&&!x.is_admin))).catch(()=>{});},[slug]);
  function startCreate(){setForm({});setModal({kind:'create'});}
  function startEdit(row){setForm(Object.fromEntries(config.fields.map(([key])=>[key,row[key] ?? ''])));setModal({kind:'edit',row});}
  function startAction(kind,row){setForm(kind==='status'&&slug==='messages'?{status:row.status==='new'?'reviewed':row.status,admin_reply:row.admin_reply||''}:{});setModal({kind,row});}
  function changeField(name,value){setForm((old)=>({...old,[name]:value}));}
  function chooseProfilePhoto(event){
    const file=event.target.files?.[0];event.target.value='';
    if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)){setProfilePhotoFile(null);setProfilePhotoPreview('');setProfilePhotoError(t('photoInvalidType'));return;}
    if(file.size>5*1024*1024){setProfilePhotoFile(null);setProfilePhotoPreview('');setProfilePhotoError(t('photoTooLarge'));return;}
    setProfilePhotoFile(file);setProfilePhotoPreview(URL.createObjectURL(file));setProfilePhotoError('');setProfilePhotoRemoved(false);
  }
  function removeProfilePhotoFromEdit(){
    setProfilePhotoFile(null);setProfilePhotoPreview('');setProfilePhotoError('');setProfilePhotoRemoved(true);
  }
  function closeModal(){setModal(null);setProfilePhotoFile(null);setProfilePhotoPreview('');setProfilePhotoError('');setProfilePhotoRemoved(false);}
  async function submit(event){event.preventDefault();setBusy(true);setError('');setNotice('');setProfilePhotoError('');try{
    const row=modal.row; let result;
    if(modal.kind==='create'){
      const payload={...form}; if(slug==='users'){payload.role_id=Number(payload.role_id);}
      if(slug==='notifications' && payload.user_id==='')delete payload.user_id;
      if(slug==='events'){['start_date','end_date'].forEach((key)=>{if(payload[key])payload[key]=new Date(payload[key]).toISOString().slice(0,19).replace('T',' ');else delete payload[key];});if(payload.budget==='')delete payload.budget;else payload.budget=Number(payload.budget);payload.organizer_id=Number(payload.organizer_id);}
      if(slug==='notifications'&&payload.user_id)payload.user_id=Number(payload.user_id);
      result=await api(`/admin/${config.endpoint}`,{method:'POST',body:JSON.stringify(payload)});
    } else if(modal.kind==='edit'){
      const payload={...form}; if(slug==='events'){['start_date','end_date'].forEach((key)=>{if(payload[key])payload[key]=new Date(payload[key]).toISOString().slice(0,19).replace('T',' ');else payload[key]=null;});if(payload.budget!=='')payload.budget=Number(payload.budget);else payload.budget=null;payload.organizer_id=Number(payload.organizer_id);}
      result=await api(`/admin/${config.endpoint}/${row.id}`,{method:'PATCH',body:JSON.stringify(payload)});
    } else if(modal.kind==='deactivate'){
      if(!window.confirm(translateText('Deactivate this record? This action is recorded in the audit log.'))){setBusy(false);return;}
      result=await api(`/admin/${config.endpoint}/${row.id}`,{method:'DELETE'});
    } else if(modal.kind==='verify'||modal.kind==='reject'){
      result=await api(`/admin/vendors/${row.id}/verification`,{method:'PATCH',body:JSON.stringify({decision:modal.kind==='verify'?'verified':'rejected',reason:form.reason})});
    } else if(modal.kind==='moderate'){
      result=await api(`/admin/bookings/${row.id}/moderation`,{method:'PATCH',body:JSON.stringify({status:form.status,reason:form.reason})});
    } else if(modal.kind==='role'){
      result=await api(`/admin/users/${row.id}/role`,{method:'PATCH',body:JSON.stringify({role_id:Number(form.role_id)})});
    } else if(modal.kind==='package-status'){
      result=await api(`/admin/event-package-requests/${row.id}/status`,{method:'PATCH',body:JSON.stringify({status:form.status || row.status})});
    } else if(modal.kind==='status'){
      if (slug === 'messages') {
        result = await api(`/admin/contact/${row.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: form.status || row.status || 'new', admin_reply: form.admin_reply || '' }) });
      } else {
        result=await api(`/admin/users/${row.id}/status`,{method:'PATCH',body:JSON.stringify({status:form.status,reason:form.reason})});
      }
    } else if(modal.kind==='permissions'){
      result=await api(`/admin/roles/${row.id}/permissions`,{method:'PATCH',body:JSON.stringify({permission_keys:form.permission_keys||[]})});
    } else if(modal.kind==='review'){
      result=await api(`/admin/reviews/${row.id}`,{method:'PATCH',body:JSON.stringify({status:form.status})});
    } else if(modal.kind==='complaint'){
      result=await api(`/admin/complaints/${row.id}`,{method:'PATCH',body:JSON.stringify({status:form.status,resolution:form.resolution})});
    }
    if(modal.kind==='profile'){
      result=await api('/admin/profile',{method:'PATCH',body:JSON.stringify(form)});
      let updatedUser={...user,...result.user,name:result.user.full_name || result.user.name || user.name};
      onUserChange(updatedUser);
      if(profilePhotoFile){
        await api('/admin/profile/photo',{method:'PUT',body:profilePhotoFile,headers:{'Content-Type':profilePhotoFile.type}});
        updatedUser={...updatedUser,profilePhotoVersion:Date.now()};
      } else if(profilePhotoRemoved){
        await api('/admin/profile/photo',{method:'DELETE'});
        updatedUser={...updatedUser,profilePhotoUrl:'',profilePhotoVersion:Date.now()};
      }
      onUserChange(updatedUser);
      setProfilePhotoFile(null);setProfilePhotoPreview('');setProfilePhotoRemoved(false);
    }
    if(modal.kind==='setting'){result=await api(`/admin/settings/${encodeURIComponent(form.setting_key)}`,{method:'PUT',body:JSON.stringify({value:form.setting_value})});}
    const replyEmailStatus = slug === 'messages' && modal.kind === 'status' ? result?.data?.email : null;
    setNotice(modal.kind==='profile'?(DEMO_AUTH_ENABLED?t('demoProfileUpdated'):t('profileUpdatedSuccessfully'))
      : replyEmailStatus === 'sent' ? 'Contact message updated and reply email sent.'
        : replyEmailStatus === 'not_configured' ? 'Contact message updated. The reply was saved, but email is not configured.'
          : replyEmailStatus === 'failed' ? 'Contact message updated. The reply was saved, but email delivery failed.'
            : 'Changes saved.');
    setModal(null);if(slug!=='profile')await load(pagination.page);
  }catch(issue){setError(issue.message);if(modal.kind==='profile'&&(profilePhotoFile||profilePhotoRemoved))setProfilePhotoError(issue.message);}finally{setBusy(false);}}
  async function deleteContactMessage(row){
    if(!window.confirm(translateText(`Permanently delete contact message #${row.id}? This action is recorded in the audit log.`)))return;
    setBusy(true);setError('');setNotice('');
    try{
      await api(`/admin/contact/${row.id}`,{method:'DELETE'});
      setNotice('Contact message deleted.');
      const lastPage=Math.max(1,Math.ceil((pagination.total-1)/pagination.pageSize));
      await load(Math.min(pagination.page,lastPage));
    }catch(issue){setError(issue.message);}finally{setBusy(false);}
  }
  async function toggleContactArchive(row){
    setBusy(true);setError('');setNotice('');
    try{
      const archive = !row.archived_at;
      await api(`/admin/contact/${row.id}/archive`,{method:'PATCH',body:JSON.stringify({archived:archive})});
      setNotice(archive ? 'Contact message archived.' : 'Contact message restored.');
      const lastPage=Math.max(1,Math.ceil((pagination.total-1)/pagination.pageSize));
      await load(Math.min(pagination.page,lastPage));
    }catch(issue){setError(issue.message);}finally{setBusy(false);}
  }
  async function toggleContactRead(row){
    setBusy(true);setError('');setNotice('');
    try{
      const read=row.read_status==='unread';
      await api(`/admin/contact/${row.id}/read`,{method:'PATCH',body:JSON.stringify({read})});
      setNotice(read?'Contact message marked as read.':'Contact message marked as unread.');
      await load(pagination.page);
    }catch(issue){setError(issue.message);}finally{setBusy(false);}
  }
  const actions=(row)=>{const names=config.actions||[];return names.map((action)=>{
    if(action==='delete')return <button key={action} className="text-action subtle-danger" type="button" disabled={busy} onClick={()=>deleteContactMessage(row)}>Delete</button>;
    if(action==='archive')return <button key={action} className="text-action" type="button" disabled={busy} onClick={()=>toggleContactArchive(row)}>{row.archived_at?'Restore':'Archive'}</button>;
    if(action==='read')return <button key={action} className="text-action" type="button" disabled={busy} onClick={()=>toggleContactRead(row)}>{row.read_status==='unread'?'Mark read':'Mark unread'}</button>;
    const label={edit:'Edit',deactivate:'Deactivate',verify:'Verify',reject:'Reject',moderate:'Moderate',role:'Change role',status:slug==='messages'?'Update status':row.status==='suspended'?'Activate':'Suspend','package-status':'Update status',permissions:'Permissions',review:'Moderate review',complaint:'Update complaint',view:'View message'}[action];
    const danger=['deactivate','reject'].includes(action)||(action==='status'&&slug!=='messages');
    return <button key={action} className={`text-action ${danger?'subtle-danger':''}`} type="button" onClick={()=>startAction(action==='package-status'?'package-status':action,row)}>{label}</button>;
  });};
  const title=translateText(config.title, language);
  const availableFields=slug==='users'?[['full_name','Full name','text'],['email','Email','email'],['phone','Phone','text'],['password','Temporary password (min. 16 characters)','password'],['role_id','Role','select',roleRows.map((r)=>`${r.id}:${r.name}`).join(',')]]:config.fields||[];
  function modalTitle() {
    const titles = {
      create: `Create ${slug === 'categories' ? 'category' : slug === 'users' ? 'user' : slug === 'events' ? 'event' : slug === 'notifications' ? 'notification' : 'role'}`,
      edit: `Edit ${title}`,
      verify: 'Verify vendor',
      reject: 'Reject vendor',
      moderate: 'Moderate booking',
      role: 'Change user role',
      status: slug === 'messages' ? 'Update contact message' : 'Update account status',
      'package-status': 'Update package request status',
      permissions: 'Role permissions',
      review: 'Moderate review',
      complaint: 'Update complaint',
      setting: 'Save system setting',
      profile: t('updateProfile'),
    };
    return translateText(titles[modal.kind] || 'Confirm action', language);
  }

  function renderModalFields() {
    if (modal.kind === 'create' || modal.kind === 'edit') {
      return availableFields.map((field) => (
        <React.Fragment key={field[0]}>
          {field[2] === 'select' && slug === 'users' ? (
            <label className="field">
              <span>{field[1]}</span>
              <select required value={form.role_id || ''} onChange={(event) => changeField('role_id', event.target.value)}>
                <option value="">Choose a role</option>
                {roleRows.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
              </select>
            </label>
          ) : (
            <Field field={field} value={form[field[0]]} onChange={changeField} />
          )}
        </React.Fragment>
      ));
    }

    if (modal.kind === 'verify' || modal.kind === 'reject' || modal.kind === 'status' || modal.kind === 'package-status') {
      if (slug === 'package-requests') {
        return <label className="field"><span>Request status</span><select value={form.status || modal.row.status} onChange={(event) => changeField('status', event.target.value)}>{['new', 'reviewed', 'replied', 'closed'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>;
      }
      if (slug === 'messages') {
        return (
          <>
            <p className="muted">Update the message status or reply to the customer. Email delivery is reported after saving.</p>
            <label className="field">
              <span>Message status</span>
              <select value={form.status || modal.row.status || 'new'} onChange={(event) => changeField('status', event.target.value)}>
                {['new', 'reviewed', 'in_progress', 'replied', 'resolved', 'closed'].map((value) => <option key={value} value={value}>{value === 'reviewed' ? 'Read' : value}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Reply to customer (emailed when SMTP is configured)</span>
              <textarea rows="4" maxLength="2000" value={form.admin_reply || ''} onChange={(event) => changeField('admin_reply', event.target.value)} />
            </label>
          </>
        );
      }

      return (
        <>
          <p className="muted">This sensitive action is written to the audit log.</p>
          <label className="field">
            <span>Decision reason</span>
            <textarea required minLength="5" maxLength="500" rows="4" value={form.reason || ''} onChange={(event) => changeField('reason', event.target.value)} />
          </label>
          {modal.kind === 'status' && (
            <label className="field">
              <span>New status</span>
              <select value={form.status || 'suspended'} onChange={(event) => changeField('status', event.target.value)}>
                <option value="suspended">Suspended</option>
                <option value="active">Active</option>
                <option value="pending">Pending</option>
              </select>
            </label>
          )}
        </>
      );
    }

    if (modal.kind === 'moderate') {
      return (
        <>
          <label className="field">
            <span>Moderation outcome</span>
            <select required value={form.status || 'under_review'} onChange={(event) => changeField('status', event.target.value)}>
              {['under_review', 'accepted', 'rejected', 'cancelled'].map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Reason</span>
            <textarea required minLength="5" maxLength="500" value={form.reason || ''} onChange={(event) => changeField('reason', event.target.value)} />
          </label>
        </>
      );
    }

    if (modal.kind === 'role') {
      return (
        <label className="field">
          <span>Role</span>
          <select required value={form.role_id || ''} onChange={(event) => changeField('role_id', event.target.value)}>
            <option value="">Choose a role</option>
            {roleRows.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
        </label>
      );
    }

    if (modal.kind === 'permissions') {
      return (
        <div className="check-list">
          {permissions.map((permission) => (
            <label key={permission}>
              <input
                type="checkbox"
                checked={(form.permission_keys || []).includes(permission)}
                onChange={(event) => changeField('permission_keys', event.target.checked ? [...(form.permission_keys || []), permission] : (form.permission_keys || []).filter((entry) => entry !== permission))}
              />
              {permission}
            </label>
          ))}
        </div>
      );
    }

    if (modal.kind === 'review') {
      return (
        <label className="field">
          <span>Review visibility</span>
          <select value={form.status || modal.row.status} onChange={(event) => changeField('status', event.target.value)}>
            <option value="published">Published</option>
            <option value="hidden">Hidden</option>
            <option value="flagged">Flagged</option>
          </select>
        </label>
      );
    }

    if (modal.kind === 'complaint') {
      return (
        <>
          <label className="field">
            <span>Status</span>
            <select value={form.status || modal.row.status} onChange={(event) => changeField('status', event.target.value)}>
              <option>open</option>
              <option>investigating</option>
              <option>resolved</option>
              <option>dismissed</option>
            </select>
          </label>
          <label className="field">
            <span>Resolution note</span>
            <textarea value={form.resolution || ''} maxLength="1000" onChange={(event) => changeField('resolution', event.target.value)} />
          </label>
        </>
      );
    }

    if (modal.kind === 'setting') {
      return (
        <>
          <label className="field">
            <span>Setting key</span>
            <input required pattern="[a-z][a-z0-9_.-]{1,119}" value={form.setting_key || ''} onChange={(event) => changeField('setting_key', event.target.value)} />
          </label>
          <label className="field">
            <span>Setting value</span>
            <textarea required maxLength="4000" value={form.setting_value || ''} onChange={(event) => changeField('setting_value', event.target.value)} />
          </label>
        </>
      );
    }

    if (modal.kind === 'profile') {
      return (
        <>
          <div className="field">
            <span>{t('profilePhoto')}</span>
            <div className="profile-photo-field">
              <div className="profile-photo-field-preview">
                {profilePhotoPreview || (!profilePhotoRemoved && user.profilePhotoUrl)
                  ? <img src={profilePhotoPreview || user.profilePhotoUrl} alt="" />
                  : <UserRound size={28} aria-hidden="true" />}
              </div>
              <div className="profile-photo-field-controls">
                <input ref={profilePhotoInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseProfilePhoto} aria-label={t('choosePhoto')} />
                <button className="button secondary small" type="button" onClick={() => profilePhotoInputRef.current?.click()} disabled={busy}>{t(profilePhotoFile || (!profilePhotoRemoved && user.profilePhotoUrl) ? 'changePhoto' : 'choosePhoto')}</button>
                {(profilePhotoFile || (!profilePhotoRemoved && user.profilePhotoUrl)) && <button className="text-action subtle-danger" type="button" onClick={removeProfilePhotoFromEdit} disabled={busy}>{t('removePhoto')}</button>}
                <small className="profile-photo-field-hint">{t('photoFormatHint')}</small>
                {DEMO_AUTH_ENABLED && <small className="profile-photo-field-hint">{t('demoProfileStorageHint')}</small>}
                {profilePhotoError && <small className="profile-photo-message error" role="alert">{profilePhotoError}</small>}
              </div>
            </div>
          </div>
          <label className="field">
            <span>{t('fullName')}</span>
            <input required maxLength={160} value={form.full_name || ''} onChange={(event) => changeField('full_name', event.target.value)} />
          </label>
          <label className="field">
            <span>{t('phone')}</span>
            <input maxLength={40} value={form.phone || ''} onChange={(event) => changeField('phone', event.target.value)} />
          </label>
          <div className="field">
            <span>{t('email')}</span>
            <input value={user.email} disabled />
          </div>
        </>
      );
    }

    if (modal.kind === 'deactivate') {
      return <p>Deactivate record #{modal.row.id}? Existing related records will be preserved. This action is recorded in the audit log.</p>;
    }

    return null;
  }

  return (
    <section>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{t('systemControl')}</p>
          <h2>{title}</h2>
          <p className="muted">{t('manageRecords')}</p>
        </div>
        {config.create && <button className="button" onClick={startCreate}>{t('createNew')}</button>}
      </div>
      {notice && <div className="alert success">{translateText(notice, language)}</div>}
      {error && <div className="alert error">{translateText(error, language)}<button className="dismiss" onClick={() => setError('')}>{t('dismiss')}</button></div>}
      {slug === 'profile' && (
        <div className="panel profile-panel">
          <ProfilePhotoDisplay user={user} isAdmin={!user.role || user.role === 'admin' || /admin/i.test(String(user.roles || ''))}/>
          <div>
            <h3>{user.full_name}</h3>
            <p className="muted">{user.email}</p>
            <p>{user.phone || 'No phone on profile'}</p>
          </div>
          <button className="button secondary" onClick={() => { setForm({ full_name: user.full_name || user.name || '', phone: user.phone || '' }); setProfilePhotoFile(null); setProfilePhotoPreview(''); setProfilePhotoError(''); setProfilePhotoRemoved(false); setModal({ kind: 'profile' }); }}>{`${t('edit')} ${t('profile')}`}</button>
        </div>
      )}
      {slug === 'reports' ? <Reports user={user} /> : slug === 'settings' ? <SettingsPage user={user} /> : (
        <>
          <div className="toolbar">
            <form className="search-box" onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); }}>
              <Search size={17} />
              <input placeholder={t('searchRecords')} value={query} onChange={(event) => setQuery(event.target.value)} />
              <button type="submit">{t('search')}</button>
            </form>
            {statuses.length > 0 && (
              <select className="filter-select" value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="">{t('allStatuses')}</option>
                  {statuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
              </select>
            )}
            {config.inquiryTypes && (
              <select className="filter-select" aria-label="Filter by inquiry type" value={inquiryType} onChange={(event) => setInquiryType(event.target.value)}>
                <option value="">All inquiry types</option>
                {config.inquiryTypes.map((option) => <option key={option.value} value={option.value}>{translateText(option.label, language)}</option>)}
              </select>
            )}
            {slug === 'messages' && (
              <select className="filter-select" aria-label="Filter archived contact messages" value={archived} onChange={(event) => setArchived(event.target.value)}>
                <option value="active">Active messages</option>
                <option value="archived">Archived messages</option>
                <option value="all">All messages</option>
              </select>
            )}
            <span className="result-count">{pagination.total} records</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {config.columns.map((column) => <th key={column}>{column.replaceAll('_', ' ')}</th>)}
                  {!config.readonly && slug !== 'audit-logs' && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={config.columns.length + 1}><div className="loading"><span className="spinner" />{t('loading')}</div></td></tr>
                ) : data.length === 0 ? (
                  <tr><td colSpan={config.columns.length + 1}><div className="empty"><div className="empty-icon">⌕</div><strong>{t('noRecords')}</strong><span>{t('tryDifferentFilters')}</span></div></td></tr>
                ) : data.map((row) => (
                  <tr key={row.id ?? row.setting_key}>
                    {config.columns.map((column) => (
                      <td key={column} title={display(row[column])}>
                        {column === 'status' || column === 'verification_status' ? (
                          <span className={`pill ${String(row[column]).toLowerCase()}`}>{column === 'status' ? statusLabel(row[column]) : display(row[column])}</span>
                        ) : (
                          <span className="cell-value">{display(row[column])}</span>
                        )}
                      </td>
                    ))}
                    {!config.readonly && slug !== 'audit-logs' && (
                      <td><div className="row-actions">{actions(row)}</div></td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination">
            <span>Showing {data.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}“{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}</span>
            <div>
              <button className="icon-button" disabled={pagination.page <= 1 || loading} onClick={() => load(pagination.page - 1)} aria-label="Previous page"><ChevronLeft size={18} /></button>
              <span>Page {pagination.page} of {Math.max(1, Math.ceil(pagination.total / pagination.pageSize))}</span>
              <button className="icon-button" disabled={pagination.page * pagination.pageSize >= pagination.total || loading} onClick={() => load(pagination.page + 1)} aria-label="Next page"><ChevronRight size={18} /></button>
            </div>
          </div>
        </>
      )}
      {modal?.kind === 'view' ? <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && closeModal()}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="contact-message-title"><div className="modal-head"><h2 id="contact-message-title">Contact message {modal.row.reference_id}</h2><button className="icon-button" type="button" onClick={closeModal} aria-label="Close"><X size={18}/></button></div><div className="modal-body"><p><strong>From:</strong> {modal.row.full_name} ({modal.row.email})</p>{modal.row.phone && <p><strong>Phone:</strong> {modal.row.phone}</p>}<p><strong>Subject:</strong> {modal.row.subject}</p><p><strong>Inquiry:</strong> {modal.row.inquiry_type}</p><p><strong>Status:</strong> {modal.row.status}</p><p><strong>Received:</strong> {modal.row.created_at}</p><div className="panel" style={{ padding: '14px', whiteSpace: 'pre-wrap' }}>{modal.row.message}</div>{modal.row.admin_reply && <div><strong>Admin reply</strong><p>{modal.row.admin_reply}</p></div>}</div><div className="modal-foot"><button className="button secondary" type="button" onClick={closeModal}>Close</button><button className="button" type="button" onClick={() => startAction('status', modal.row)}>Update status</button></div></section></div> : modal && <Modal title={modalTitle()} onClose={closeModal} onSubmit={submit} busy={busy} submitLabel={modal.kind === 'deactivate' ? 'Deactivate' : t('save')} cancelLabel={modal.kind === 'profile' ? t('cancel') : 'Cancel'} closeLabel={modal.kind === 'profile' ? t('close') : 'Close'} danger={['deactivate', 'reject', 'status'].includes(modal.kind)}>{renderModalFields()}</Modal>}
    </section>
  );
}

function DataPage(props) {
  return props.slug === 'roles'
    ? <AdminRoleManagement user={props.user} />
    : props.slug === 'categories'
    ? <AdminServiceCategories />
    : props.slug === 'vendor-verification'
          ? <AdminProviderVerification />
      : props.slug === 'reviews'
        ? <AdminReviewsComplaints kind="reviews" />
        : props.slug === 'complaints'
          ? <AdminReviewsComplaints kind="complaints" />
          : <GenericDataPage {...props} />;
}

const REPORT_TABS = [
  ['overview', 'Overview', LayoutDashboard],
  ['users', 'User Reports', Users],
  ['providers', 'Provider Reports', BriefcaseBusiness],
  ['events', 'Event Reports', CalendarDays],
  ['bookings', 'Booking Reports', ClipboardList],
  ['financial', 'Financial Reports', CreditCard],
  ['support', 'Complaints & Support', MessageSquareWarning],
  ['activity', 'System Activity', Activity],
];

const REPORTS_BY_TAB = {
  users: [['users', 'User registrations']],
  providers: [['vendors', 'Provider registrations and verification'], ['vendor-performance', 'Provider performance']],
  events: [['events', 'Event creation and publication']],
  bookings: [['bookings', 'Bookings'], ['booking-outcomes', 'Cancellations and completions']],
  financial: [['payments', 'Payments'], ['refunds', 'Refunds'], ['revenue', 'Revenue trend']],
  support: [['complaints', 'Customer complaints'], ['reviews', 'Customer reviews']],
};

const REPORT_PERIODS = [
  ['today', 'Today'],
  ['7days', 'Last 7 days'],
  ['30days', 'Last 30 days'],
  ['90days', 'Last 90 days'],
  ['monthly', 'This month'],
  ['yearly', 'This year'],
  ['custom', 'Custom range'],
];

const REPORT_SORT_OPTIONS = {
  users: [['created_at', 'Created'], ['name', 'Name'], ['status', 'Status']],
  vendors: [['created_at', 'Created'], ['name', 'Business'], ['status', 'Verification status']],
  events: [['created_at', 'Created'], ['published_at', 'Published'], ['title', 'Title'], ['status', 'Status']],
  bookings: [['created_at', 'Created'], ['status', 'Status'], ['vendor', 'Provider'], ['customer', 'Customer'], ['amount', 'Amount']],
  payments: [['created_at', 'Created'], ['status', 'Status'], ['amount', 'Amount'], ['currency', 'Currency']],
  refunds: [['created_at', 'Created'], ['status', 'Status'], ['amount', 'Amount'], ['currency', 'Currency']],
  revenue: [['period', 'Date'], ['currency', 'Currency'], ['gross', 'Gross payments'], ['refunds', 'Refunds'], ['net', 'Net revenue']],
  categories: [['category', 'Category'], ['bookings', 'Bookings'], ['completed', 'Completed']],
  reviews: [['created_at', 'Created'], ['rating', 'Rating'], ['vendor', 'Provider'], ['customer', 'Customer']],
  complaints: [['created_at', 'Created'], ['status', 'Status'], ['customer', 'Customer']],
  'vendor-performance': [['vendor', 'Provider'], ['bookings', 'Bookings'], ['completed', 'Completed'], ['rating', 'Rating']],
  'booking-outcomes': [['outcome_at', 'Outcome date'], ['status', 'Status'], ['vendor', 'Provider'], ['customer', 'Customer']],
};

const REPORT_STATUS_OPTIONS = {
  users: ['active', 'pending', 'suspended'],
  vendors: ['pending', 'under_review', 'information_requested', 'verified', 'rejected', 'suspended'],
  events: ['draft', 'pending_approval', 'active', 'published', 'booked', 'in_progress', 'completed', 'rejected', 'cancelled'],
  bookings: ['requested', 'quoted', 'accepted', 'rejected', 'under_review', 'completed', 'cancelled'],
  payments: ['pending', 'authorized', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded', 'refund_pending'],
  refunds: ['pending', 'processing', 'succeeded', 'failed', 'rejected'],
  reviews: ['published', 'hidden', 'flagged'],
  complaints: ['open', 'under_review', 'investigating', 'resolved', 'closed', 'dismissed'],
  'booking-outcomes': ['completed', 'cancelled'],
};

const DEFAULT_REPORT_FOR_TAB = {
  users: 'users',
  providers: 'vendors',
  events: 'events',
  bookings: 'bookings',
  financial: 'payments',
  support: 'complaints',
};

function reportsTabForInitialReport(initialReport) {
  if (REPORT_TABS.some(([tab]) => tab === initialReport)) return initialReport;
  if (initialReport === 'users') return 'users';
  if (['vendors', 'vendor-performance'].includes(initialReport)) return 'providers';
  if (initialReport === 'events') return 'events';
  if (['bookings', 'booking-outcomes'].includes(initialReport)) return 'bookings';
  if (['payments', 'refunds', 'revenue'].includes(initialReport)) return 'financial';
  if (['complaints', 'reviews'].includes(initialReport)) return 'support';
  return 'overview';
}

function dashboardRangeForPeriod(period) {
  return period;
}

function reportRangeForPeriod(period) {
  return ({ '7days': 'last7', '30days': 'last30', '90days': 'last90' })[period] || period;
}

function formatReportNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(numeric)
    : value ?? '—';
}

function localIsoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getActivityDateBounds(period, startDate, endDate) {
  if (period === 'custom') return { dateFrom: startDate, dateTo: endDate };
  const today = new Date();
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (period === '7days') from.setDate(from.getDate() - 6);
  else if (period === '30days') from.setDate(from.getDate() - 29);
  else if (period === '90days') from.setDate(from.getDate() - 89);
  else if (period === 'monthly') from.setDate(1);
  else if (period === 'yearly') from.setMonth(0, 1);
  else if (period === 'today') return { dateFrom: localIsoDate(today), dateTo: localIsoDate(today) };
  return { dateFrom: localIsoDate(from), dateTo: localIsoDate(today) };
}

function downloadReportBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Reports({ initialReport = 'overview', user } = {}) {
  const [activeTab, setActiveTab] = useState(() => reportsTabForInitialReport(initialReport));
  const initialTab = reportsTabForInitialReport(initialReport);
  const initialReportKey = REPORTS_BY_TAB[initialTab]?.some(([key]) => key === initialReport)
    ? initialReport
    : DEFAULT_REPORT_FOR_TAB[initialTab] || 'users';
  const [report, setReport] = useState(initialReportKey);
  const [period, setPeriod] = useState('30days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [currency, setCurrency] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [vendorId, setProviderId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [sortBy, setSortBy] = useState('');
  const [sortDirection, setSortDirection] = useState('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState(null);
  const [overview, setOverview] = useState(null);
  const [activity, setActivity] = useState(null);
  const [activityModule, setActivityModule] = useState('');
  const [activityOutcome, setActivityOutcome] = useState('');
  const [activitySeverity, setActivitySeverity] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const canViewFinancials = hasAdminPermission(user, 'payments.view');

  const parameters = new URLSearchParams({
    report,
    period: reportRangeForPeriod(period),
    page: String(page),
    pageSize: String(pageSize),
    sortDirection,
  });
  if (period === 'custom' && startDate && endDate) {
    parameters.set('startDate', startDate);
    parameters.set('endDate', endDate);
  }
  if (status) parameters.set('status', status);
  if (q.trim()) parameters.set('q', q.trim());
  if (currency.trim()) parameters.set('currency', currency.trim().toUpperCase());
  if (categoryId) parameters.set('categoryId', categoryId);
  if (vendorId) parameters.set('vendorId', vendorId);
  if (customerId) parameters.set('customerId', customerId);
  if (sortBy) parameters.set('sortBy', sortBy);

  useEffect(() => {
    if (DEMO_AUTH_ENABLED) {
      setError('Reports require a connected administrator database and are unavailable in demo mode.');
      setLoading(false);
      return undefined;
    }
    if (activeTab === 'financial' && !canViewFinancials) {
      setData(null);
      setLoading(false);
      setError('Your account does not have permission to view financial reports.');
      return undefined;
    }
    if (period === 'custom' && (!startDate || !endDate)) {
      setOverview(null);
      setData(null);
      setActivity(null);
      setError('');
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    if (activeTab === 'overview') {
      setOverview(null);
      const params = { range: dashboardRangeForPeriod(period) };
      if (period === 'custom') {
        params.from = startDate;
        params.to = endDate;
      }
      apiClient.get('/admin/reports/overview', { params, signal: controller.signal })
        .then((response) => {
          if (!response.data?.data || typeof response.data.data !== 'object') {
            throw new Error('The reports overview response was invalid.');
          }
          setOverview(response.data.data);
        })
        .catch((issue) => {
          if (issue.name !== 'AbortError') setError(issue.response?.data?.error || issue.message || 'The overview could not be loaded.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    } else if (activeTab === 'activity') {
      setActivity(null);
      const params = {
        page,
        pageSize,
        sortBy: 'created_at',
        sortDirection: 'desc',
        ...getActivityDateBounds(period, startDate, endDate),
      };
      if (q.trim()) params.q = q.trim();
      if (activityModule) params.module = activityModule;
      if (activityOutcome) params.outcome = activityOutcome;
      if (activitySeverity) params.severity = activitySeverity;
      apiClient.get('/admin/audit-logs', { params, signal: controller.signal })
        .then((response) => setActivity(response.data))
        .catch((issue) => {
          if (issue.name !== 'AbortError') setError(issue.response?.data?.error || issue.message || 'System activity could not be loaded.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    } else {
      setData(null);
      api(`/admin/reports?${parameters.toString()}`, { signal: controller.signal })
        .then((response) => {
          setData(response);
          if (!currency && ['payments', 'refunds', 'revenue'].includes(report) && response.configuredCurrency) {
            setCurrency(response.configuredCurrency);
          }
        })
        .catch((issue) => {
          if (issue.name !== 'AbortError') setError(issue.message || 'The report could not be loaded.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }
    return () => controller.abort();
  }, [
    activeTab, report, period, startDate, endDate, status, q, currency, categoryId,
    vendorId, customerId, sortBy, sortDirection, page, pageSize, activityModule,
    activityOutcome, activitySeverity, canViewFinancials, refreshKey,
  ]);

  function chooseTab(nextTab) {
    setActiveTab(nextTab);
    setReport(DEFAULT_REPORT_FOR_TAB[nextTab] || 'users');
    setStatus('');
    setQ('');
    setCurrency('');
    setCategoryId('');
    setProviderId('');
    setCustomerId('');
    setSortBy('');
    setPage(1);
    setActivityModule('');
    setActivityOutcome('');
    setActivitySeverity('');
  }

  function clearFilters() {
    setStatus('');
    setQ('');
    setCurrency('');
    setCategoryId('');
    setProviderId('');
    setCustomerId('');
    setSortBy('');
    setSortDirection('desc');
    setActivityModule('');
    setActivityOutcome('');
    setActivitySeverity('');
    setPage(1);
  }

  async function exportReport() {
    setExporting(true);
    setError('');
    try {
      if (activeTab === 'overview') {
        const values = [
          ['Metric', 'Value'],
          ['Total users', overview?.users?.total ?? 0],
          ['Customers', overview?.users?.customers ?? 0],
          ['Providers', overview?.users?.providers ?? 0],
          ['Total events', overview?.events?.total ?? 0],
          [canViewFinancials ? 'Payments' : 'Total services', canViewFinancials
            ? (overview?.payments?.total ?? 0)
            : (overview?.services?.total ?? 0)],
          ['Total bookings', overview?.bookings?.total ?? 0],
          [],
          ['Recent activity', 'Type', 'Status', 'Date'],
          ...(overview?.recentActivity || []).map((item) => [item.title, item.type, item.status, item.created_at]),
        ];
        const escapeCell = (value) => {
          const text = value === null || value === undefined ? '' : String(value);
          const safe = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
          return `"${safe.replaceAll('"', '""')}"`;
        };
        downloadReportBlob(new Blob([`\uFEFF${values.map((row) => row.map(escapeCell).join(',')).join('\r\n')}`], {
          type: 'text/csv;charset=utf-8',
        }), 'eventhub-overview-report.csv');
      } else {
        const isActivity = activeTab === 'activity';
        const exportParams = isActivity
          ? {
            ...getActivityDateBounds(period, startDate, endDate),
            sortBy: 'created_at',
            sortDirection: 'desc',
            ...(q.trim() ? { q: q.trim() } : {}),
            ...(activityModule ? { module: activityModule } : {}),
            ...(activityOutcome ? { outcome: activityOutcome } : {}),
            ...(activitySeverity ? { severity: activitySeverity } : {}),
          }
          : Object.fromEntries([...parameters.entries()].filter(([key]) => key !== 'page' && key !== 'pageSize'));
        const response = await apiClient.get(
          isActivity ? '/admin/audit-logs/export' : `/admin/reports/export?${new URLSearchParams(exportParams).toString()}`,
          isActivity ? { params: exportParams, responseType: 'blob' } : { responseType: 'blob' },
        );
        downloadReportBlob(response.data, `${isActivity ? 'system-activity' : report}-report.csv`);
      }
    } catch (issue) {
      setError(issue.response?.data?.error || issue.message || 'The report could not be exported.');
    } finally {
      setExporting(false);
    }
  }

  const rows = data?.data || [];
  const columns = rows.length ? Object.keys(rows[0]) : [];
  const currentReportOptions = REPORTS_BY_TAB[activeTab] || [];
  const statusOptions = REPORT_STATUS_OPTIONS[report];
  const activityRows = activity?.data || [];
  const activityPageCount = Math.max(1, Math.ceil((activity?.pagination?.total || 0) / pageSize));
  const stats = [
    { title: 'Total Users', value: overview?.users?.total, detail: `${formatReportNumber(overview?.users?.customers)} customers`, icon: Users, tone: 'blue' },
    { title: 'Customers', value: overview?.users?.customers, detail: 'Registered customer accounts', icon: User, tone: 'violet' },
    { title: 'Providers', value: overview?.users?.providers, detail: `${formatReportNumber(overview?.vendors?.verified)} verified`, icon: BriefcaseBusiness, tone: 'green' },
    { title: 'Events', value: overview?.events?.total, detail: `${formatReportNumber(overview?.events?.published)} published`, icon: CalendarDays, tone: 'orange' },
    {
      title: canViewFinancials ? 'Payments' : 'Services',
      value: canViewFinancials ? overview?.payments?.total : overview?.services?.total,
      detail: canViewFinancials
        ? `${formatReportNumber(overview?.payments?.successful)} successful`
        : `${formatReportNumber(overview?.services?.pending)} awaiting review`,
      icon: canViewFinancials ? CreditCard : Store,
      tone: 'cyan',
    },
    { title: 'Bookings', value: overview?.bookings?.total, detail: `${formatReportNumber(overview?.bookings?.completed)} completed`, icon: ClipboardList, tone: 'rose' },
  ];

  return (
    <section className="admin-reports admin-reports-page">
      <header className="reports-page-heading">
        <div className="reports-heading-title">
          <span className="reports-heading-icon"><ChartNoAxesCombined size={20}/></span>
          <div>
            <p className="eyebrow">Administrator analytics</p>
            <h1>Reports &amp; Analytics</h1>
            <p className="muted">Monitor platform performance with live, database-backed reporting.</p>
          </div>
        </div>
        <div className="reports-heading-actions">
          <button className="button secondary" type="button" disabled={loading} onClick={() => setRefreshKey((value) => value + 1)}>
            <RotateCcw size={16}/> Refresh
          </button>
          <button className="button secondary" type="button" disabled={loading || exporting} onClick={() => window.print()}>
            <Printer size={16}/> Save as PDF
          </button>
          <button className="button" type="button" disabled={loading || exporting || (!overview && !data && !activity)} onClick={exportReport}>
            <Download size={16}/> {exporting ? 'Preparing…' : 'Export CSV'}
          </button>
        </div>
      </header>

      <div className="reports-date-toolbar">
        <div className="reports-date-heading"><CalendarRange size={17}/><span>Date range</span></div>
        <label className="sr-only" htmlFor="reports-date-range">Select report date range</label>
        <select id="reports-date-range" value={period} onChange={(event) => { setPeriod(event.target.value); setPage(1); }}>
          {REPORT_PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {period === 'custom' && <>
          <label><span>From</span><input type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); setPage(1); }}/></label>
          <label><span>To</span><input type="date" min={startDate || undefined} value={endDate} onChange={(event) => { setEndDate(event.target.value); setPage(1); }}/></label>
        </>}
        {loading && <span className="reports-loading-label" role="status">Updating report…</span>}
      </div>

      <nav className="reports-tabs" role="tablist" aria-label="Report categories">
        {REPORT_TABS.map(([tab, label, Icon]) => <button
          key={tab}
          id={`reports-tab-${tab}`}
          className={`reports-tab${activeTab === tab ? ' is-active' : ''}`}
          type="button"
          role="tab"
          aria-selected={activeTab === tab}
          aria-controls="reports-tabpanel"
          onClick={() => chooseTab(tab)}
        ><Icon size={16}/><span>{label}</span></button>)}
      </nav>

      {error && <div className="alert error" role="alert">{error}</div>}

      <div id="reports-tabpanel" role="tabpanel" aria-labelledby={`reports-tab-${activeTab}`} className="reports-content">
        {activeTab === 'overview' && <>
          <section className="reports-stat-grid" aria-label="Platform statistics">
            {stats.map(({ title, value, detail, icon: Icon, tone }) => <article className={`reports-stat-card tone-${tone}`} key={title}>
              <div className="reports-stat-top"><span>{title}</span><span className="reports-stat-icon"><Icon size={17}/></span></div>
              {loading && value === undefined ? <span className="reports-skeleton-value" aria-hidden="true"/> : <strong>{formatReportNumber(value)}</strong>}
              <small>{detail}</small>
            </article>)}
          </section>
          {overview && <React.Suspense fallback={<div className="reports-chart-empty" role="status">Loading charts…</div>}>
            <AdminReportsCharts overview={overview}/>
          </React.Suspense>}
          {overview && <section className="panel reports-activity-preview">
            <div className="reports-section-heading"><div><h2>Recent platform activity</h2><p>Latest activity recorded for the selected date range</p></div><Activity size={18}/></div>
            {(overview.recentActivity || []).length
              ? <div className="reports-activity-table-wrap"><table className="reports-data-table">
                <thead><tr><th>Activity</th><th>Type</th><th>Status</th><th>Date</th></tr></thead>
                <tbody>{overview.recentActivity.map((item) => <tr key={`${item.type}-${item.id}`}>
                  <td>{item.title}</td><td>{String(item.type || '').replaceAll('_', ' ')}</td>
                  <td><span className={`reports-status status-${item.status}`}>{String(item.status || 'unknown').replaceAll('_', ' ')}</span></td>
                  <td>{item.created_at ? new Date(item.created_at).toLocaleString() : '—'}</td>
                </tr>)}</tbody>
              </table></div>
              : <div className="reports-chart-empty">No recent activity in this date range.</div>}
          </section>}
          {!overview && loading && <div className="reports-overview-skeleton" aria-label="Loading report statistics">
            {Array.from({ length: 6 }, (_, index) => <div className="reports-stat-card" key={index}><span className="reports-skeleton-value"/></div>)}
          </div>}
        </>}

        {activeTab !== 'overview' && activeTab !== 'activity' && <>
          <div className="reports-filter-panel panel">
            {currentReportOptions.length > 1 && <label className="reports-filter-field"><span>Report type</span><select value={report} onChange={(event) => { setReport(event.target.value); setStatus(''); setSortBy(''); setPage(1); }}>
              {currentReportOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>}
            <label className="reports-filter-field reports-search-field"><span>Search records</span><input type="search" maxLength={120} value={q} placeholder="Search report records" onChange={(event) => { setQ(event.target.value); setPage(1); }}/></label>
            {statusOptions && <label className="reports-filter-field"><span>Status</span><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
              <option value="">All statuses</option>
              {statusOptions.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}
            </select></label>}
            {['payments', 'refunds', 'revenue'].includes(report) && <label className="reports-filter-field"><span>Currency</span><input maxLength={3} pattern="[A-Za-z]{3}" value={currency} placeholder="Any" onChange={(event) => { setCurrency(event.target.value.toUpperCase()); setPage(1); }}/></label>}
            {['bookings', 'categories', 'reviews', 'complaints', 'vendor-performance', 'booking-outcomes'].includes(report) && <>
              <label className="reports-filter-field"><span>Category ID</span><input type="number" min="1" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}/></label>
              <label className="reports-filter-field"><span>Provider ID</span><input type="number" min="1" value={vendorId} onChange={(event) => { setProviderId(event.target.value); setPage(1); }}/></label>
              <label className="reports-filter-field"><span>Customer ID</span><input type="number" min="1" value={customerId} onChange={(event) => { setCustomerId(event.target.value); setPage(1); }}/></label>
            </>}
            <label className="reports-filter-field"><span>Sort by</span><select value={sortBy} onChange={(event) => { setSortBy(event.target.value); setPage(1); }}>
              <option value="">Default</option>
              {(REPORT_SORT_OPTIONS[report] || []).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label className="reports-filter-field"><span>Direction</span><select value={sortDirection} onChange={(event) => { setSortDirection(event.target.value); setPage(1); }}>
              <option value="desc">Newest first</option><option value="asc">Oldest first</option>
            </select></label>
            <label className="reports-filter-field"><span>Rows per page</span><select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
              {[10, 20, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <button type="button" className="button secondary reports-clear-button" onClick={clearFilters}>Clear filters</button>
          </div>
          <section className="panel reports-table-panel">
            <div className="reports-table-heading">
              <div><h2>{currentReportOptions.find(([value]) => value === report)?.[1] || 'Report records'}</h2>
                <p>{formatReportNumber(data?.pagination?.total || 0)} records{data?.generatedAt ? ` · Generated ${new Date(data.generatedAt).toLocaleString()}` : ''}</p></div>
              {loading && <span className="reports-loading-label" role="status">Loading…</span>}
            </div>
            <div className="reports-table-scroll"><table className="reports-data-table">
              <thead><tr>{columns.map((column) => <th key={column}>{column.replaceAll('_', ' ')}</th>)}</tr></thead>
              <tbody>
                {rows.map((row, index) => <tr key={row.id ?? row.booking_reference ?? `${index}`}>
                  {columns.map((column) => <td key={column}>{row[column] === null || row[column] === undefined ? '—' : formatReportNumber(row[column])}</td>)}
                </tr>)}
                {!rows.length && <tr><td className="reports-empty-cell" colSpan={Math.max(1, columns.length)}>{loading ? 'Loading report records…' : 'No records match these filters.'}</td></tr>}
              </tbody>
            </table></div>
            <div className="reports-pagination">
              <span>Page {data?.pagination?.page || 1} of {Math.max(1, data?.pagination?.totalPages || 1)}</span>
              <div><button className="button secondary" type="button" disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16}/> Previous</button>
                <button className="button secondary" type="button" disabled={loading || page >= (data?.pagination?.totalPages || 1)} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={16}/></button></div>
            </div>
          </section>
        </>}

        {activeTab === 'activity' && <>
          <div className="reports-filter-panel panel">
            <label className="reports-filter-field reports-search-field"><span>Search activity</span><input type="search" maxLength={120} value={q} placeholder="Actor, action, entity, or ID" onChange={(event) => { setQ(event.target.value); setPage(1); }}/></label>
            <label className="reports-filter-field"><span>Module</span><input maxLength={80} value={activityModule} placeholder="Any module" onChange={(event) => { setActivityModule(event.target.value); setPage(1); }}/></label>
            <label className="reports-filter-field"><span>Outcome</span><select value={activityOutcome} onChange={(event) => { setActivityOutcome(event.target.value); setPage(1); }}>
              <option value="">All outcomes</option><option value="success">Success</option><option value="failure">Failure</option>
            </select></label>
            <label className="reports-filter-field"><span>Severity</span><select value={activitySeverity} onChange={(event) => { setActivitySeverity(event.target.value); setPage(1); }}>
              <option value="">All severities</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option>
            </select></label>
            <label className="reports-filter-field"><span>Rows per page</span><select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
              {[10, 20, 50, 100].map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <button type="button" className="button secondary reports-clear-button" onClick={clearFilters}>Clear filters</button>
          </div>
          <section className="panel reports-table-panel">
            <div className="reports-table-heading"><div><h2>Audit activity</h2><p>{formatReportNumber(activity?.pagination?.total || 0)} read-only records from the audit log</p></div>
              {loading && <span className="reports-loading-label" role="status">Loading…</span>}</div>
            <div className="reports-table-scroll"><table className="reports-data-table">
              <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Module</th><th>Entity</th><th>Outcome</th><th>Severity</th></tr></thead>
              <tbody>{activityRows.map((row) => <tr key={row.id}>
                <td>{row.created_at ? new Date(String(row.created_at).replace(' ', 'T')).toLocaleString() : '—'}</td>
                <td>{row.actor_name || `User #${row.actor_id}`}</td>
                <td>{String(row.action || '').replaceAll('.', ' · ').replaceAll('_', ' ')}</td>
                <td>{row.module || '—'}</td>
                <td>{row.entity_type ? `${row.entity_type}${row.entity_id ? ` #${row.entity_id}` : ''}` : '—'}</td>
                <td><span className={`reports-status status-${row.outcome}`}>{row.outcome || '—'}</span></td>
                <td><span className={`reports-status status-${row.severity}`}>{row.severity || '—'}</span></td>
              </tr>)}
                {!activityRows.length && <tr><td className="reports-empty-cell" colSpan={7}>{loading ? 'Loading activity…' : 'No activity matches these filters.'}</td></tr>}
              </tbody>
            </table></div>
            <div className="reports-pagination"><span>Page {activity?.pagination?.page || 1} of {activityPageCount}</span>
              <div><button className="button secondary" type="button" disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16}/> Previous</button>
                <button className="button secondary" type="button" disabled={loading || page >= activityPageCount} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={16}/></button></div>
            </div>
          </section>
        </>}
      </div>
    </section>
  );
}

const SYSTEM_MANAGEMENT_TABS = [
  { id: 'general', label: 'General Settings', icon: Settings },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'notifications', label: 'Notification Settings', icon: Bell },
  { id: 'maintenance', label: 'Maintenance & Backup', icon: Wrench },
  { id: 'logs', label: 'System / Audit Logs', icon: FileText },
  { id: 'information', label: 'System Information', icon: Info },
];

const INTEGRATION_SETUP_GUIDES = {
  email: { url: 'https://nodemailer.com/smtp', label: 'SMTP setup documentation' },
  google: { url: 'https://console.cloud.google.com/apis/credentials', label: 'Google Cloud Console credentials' },
  microsoft: { url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', label: 'Microsoft Entra app registrations' },
  payment: { url: 'https://docs.chapa.co/', label: 'Chapa documentation' },
  r2: { url: 'https://developers.cloudflare.com/r2/', label: 'Cloudflare R2 documentation' },
};

const SYSTEM_HEALTH_REFRESH_INTERVAL_MS = 60_000;
const SYSTEM_HEALTH_TIMEOUT_MS = 10_000;
const DEFAULT_MAINTENANCE_MESSAGE = 'We are performing scheduled maintenance. Please check back soon.';

function formatMaintenanceDateTime(value, timeZone) {
  if (!value) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(value));
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  } catch {
    return '';
  }
}

function parseMaintenanceDateTime(value, timeZone) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const requested = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(requested));
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, Number(part)]));
    const represented = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute);
    const instant = new Date(requested - (represented - requested));
    return formatMaintenanceDateTime(instant.toISOString(), timeZone) === value
      ? instant.toISOString()
      : null;
  } catch {
    return null;
  }
}

function maintenanceDraftFromResponse(data) {
  return {
    enabled: Boolean(data.enabled),
    message: data.message || DEFAULT_MAINTENANCE_MESSAGE,
    startAt: data.startAt || null,
    endAt: data.endAt || null,
    version: Number(data.version) || 1,
    timeZone: data.timeZone || 'UTC',
  };
}

function ApiSettingsPage({ user, currentPath }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const canManageSettings = hasAdminPermission(user, 'system.settings.manage');
  const canManageBackups = hasAdminPermission(user, 'system.backups.manage');
  const canManageSecurity = hasAdminPermission(user, 'system.security.manage');
  const [settings, setSettings] = useState(null);
  const [savedSettings, setSavedSettings] = useState(null);
  const [maintenanceData, setMaintenanceData] = useState(null);
  const [maintenanceDraft, setMaintenanceDraft] = useState(null);
  const [maintenanceSavedDraft, setMaintenanceSavedDraft] = useState(null);
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [maintenanceSaving, setMaintenanceSaving] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState('');
  const [maintenanceNotice, setMaintenanceNotice] = useState('');
  const [maintenanceDialogOpen, setMaintenanceDialogOpen] = useState(false);
  const [maintenancePassword, setMaintenancePassword] = useState('');
  const [backupStatus, setBackupStatus] = useState(null);
  const [backupJobs, setBackupJobs] = useState([]);
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupError, setBackupError] = useState('');
  const [backupPassword, setBackupPassword] = useState('');
  const [backupAction, setBackupAction] = useState(null);
  const [settingsVersion, setSettingsVersion] = useState(1);
  const [configuration, setConfiguration] = useState(null);
  const [activeTab, setActiveTab] = useState(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    if (window.location.pathname.replace(/\/+$/, '') === '/admin/audit-logs') return 'logs';
    return SYSTEM_MANAGEMENT_TABS.some(({ id }) => id === requestedTab) ? requestedTab : 'general';
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [lastUpdated, setLastUpdated] = useState('');
  const [systemHealth, setSystemHealth] = useState(null);
  const [systemInfo, setSystemInfo] = useState(null);
  const [systemInfoError, setSystemInfoError] = useState('');
  const [systemVersion, setSystemVersion] = useState(null);
  const [systemHealthError, setSystemHealthError] = useState('');
  const [systemVersionError, setSystemVersionError] = useState('');
  const [backendReachable, setBackendReachable] = useState(null);
  const [frontendInitialized, setFrontendInitialized] = useState(false);
  const [frontendCheckedAt, setFrontendCheckedAt] = useState('');
  const [emailVerificationStatus, setEmailVerificationStatus] = useState(null);
  const [emailVerificationError, setEmailVerificationError] = useState('');
  const [notificationChannelStatuses, setNotificationChannelStatuses] = useState(null);
  const [notificationChannelStatusLoading, setNotificationChannelStatusLoading] = useState(false);
  const [notificationChannelStatusError, setNotificationChannelStatusError] = useState('');
  const [notificationChannelStatusAnnouncement, setNotificationChannelStatusAnnouncement] = useState('');
  const [healthCheckedAt, setHealthCheckedAt] = useState('');
  const [healthRefreshing, setHealthRefreshing] = useState(false);
  const healthRequestRef = useRef(null);
  const healthMountedRef = useRef(false);
  const [securityData, setSecurityData] = useState(null);
  const [securityDraft, setSecurityDraft] = useState(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [securitySaving, setSecuritySaving] = useState(false);
  const [securityError, setSecurityError] = useState('');
  const [securityNotice, setSecurityNotice] = useState('');
  const [integrations, setIntegrations] = useState([]);
  const [integrationSummary, setIntegrationSummary] = useState({
    configured: 0, needsAttention: 0, notConfigured: 0, activeIntegrations: 0,
  });
  const [integrationsLoading, setIntegrationsLoading] = useState(false);
  const [integrationsError, setIntegrationsError] = useState('');
  const [integrationResults, setIntegrationResults] = useState({});
  const [integrationFilter, setIntegrationFilter] = useState('all');
  const [integrationCopyNotice, setIntegrationCopyNotice] = useState('');
  const [databaseConnection, setDatabaseConnection] = useState(null);
  const [databaseConnectionError, setDatabaseConnectionError] = useState('');
  const [databaseConnectionLoading, setDatabaseConnectionLoading] = useState(false);
  const [reauthAction, setReauthAction] = useState(null);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthError, setReauthError] = useState('');
  const [logoPreviewError, setLogoPreviewError] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [officeCoordinateErrors, setOfficeCoordinateErrors] = useState({});
  const [selectedGeneralSection, setSelectedGeneralSection] = useState(() => {
    try {
      return resolveGeneralSettingsSection(
        window.location.search,
        window.localStorage.getItem('eventhub-general-settings-section'),
        { office: 'not_configured', payments: 'attention' },
      );
    } catch {
      return resolveGeneralSettingsSection(window.location.search, null, { office: 'not_configured', payments: 'attention' });
    }
  });
  const [generalSectionErrors, setGeneralSectionErrors] = useState({});
  const generalSectionChipRefs = useRef({});
  const generalSectionHeadingRefs = useRef({});
  const [setupStatuses, setSetupStatuses] = useState({
    platform: 'not_configured',
    office: 'not_configured',
    contact: 'not_configured',
    booking: 'not_configured',
    vendors: 'not_configured',
    payments: 'attention',
    registration: 'configured',
    storage: 'not_configured',
  });
  const settingsFormRef = useRef(null);
  const isSettingsTab = ['general', 'notifications', 'maintenance'].includes(activeTab);
  const dirty = settings && JSON.stringify(settings) !== JSON.stringify(savedSettings);
  const emailNotificationsEnabled = notificationChannelStatuses?.email?.status === 'configured';
  const maintenanceDirty = Boolean(maintenanceDraft && maintenanceSavedDraft
    && ['enabled', 'message', 'startAt', 'endAt'].some((key) => (
      maintenanceDraft[key] !== maintenanceSavedDraft[key]
    )));
  const securityDirty = Boolean(securityDraft && securityData
    && JSON.stringify(securityDraft) !== JSON.stringify(securityData.settings));
  const visibleTabs = canManageSettings
    ? SYSTEM_MANAGEMENT_TABS.filter(({ id }) => id !== 'security' || canManageSecurity)
    : SYSTEM_MANAGEMENT_TABS.filter(({ id }) => id === 'logs');
  const isPlatformRestricted = Boolean(settings
    && (settings.maintenance_mode || ['maintenance', 'locked'].includes(settings.platform_status)));
  const officeSettingKeys = ['office_name', 'support_address', 'office_latitude', 'office_longitude', 'office_directions_url'];
  const officeLocationDirty = Boolean(settings && savedSettings && officeSettingKeys.some(
    (key) => JSON.stringify(settings[key]) !== JSON.stringify(savedSettings[key]),
  ));
  const savedOfficeCoordinates = {
    latitude: savedSettings?.office_latitude,
    longitude: savedSettings?.office_longitude,
  };
  const savedOfficeLocationConfigured = isValidOfficeCoordinates(savedOfficeCoordinates);
  const savedOfficeCoordinateValuesPresent = [savedOfficeCoordinates.latitude, savedOfficeCoordinates.longitude]
    .some((value) => String(value ?? '').trim() !== '');
  const savedOfficeLocationInvalid = savedOfficeCoordinateValuesPresent && !savedOfficeLocationConfigured;
  const savedOfficeLocationStatus = savedOfficeLocationConfigured
    ? 'is-configured'
    : savedOfficeLocationInvalid ? 'is-invalid' : 'is-unconfigured';
  const consequentialKeys = [
    'public_registration_enabled',
    'default_registration_role',
    'platform_status',
    'maintenance_mode',
    'booking_cancellation_cutoff_hours',
    'booking_rescheduling_enabled',
    'booking_reschedule_cutoff_hours',
    'booking_confirmation_workflow',
    'vendor_require_category',
    'vendor_require_city',
    'vendor_require_description',
    'refund_request_window_days',
  ];
  const displayedIntegrations = integrations.filter((integration) => {
    if (integrationFilter === 'configured') return integration.configured;
    if (integrationFilter === 'attention') return integration.status === 'failed';
    if (integrationFilter === 'not_configured') return !integration.configured;
    return true;
  });
  const notificationStatusLabels = {
    configured: t('configured'),
    notConfigured: t('notConfigured'),
    needsAttention: t('needsAttention'),
    notSupported: t('notSupported'),
    checking: t('notificationStatusChecking'),
  };
  const emailVerificationStatusLabel = emailVerificationStatus
    ? getNotificationStatusLabel(emailVerificationStatus, notificationStatusLabels)
    : emailVerificationError ? t('statusCouldNotBeChecked') : t('notificationStatusChecking');
  const emailNotificationDisabledReason = emailVerificationStatus === 'needs_attention'
    ? t('emailNotificationsNeedsAttention')
    : emailVerificationStatus === 'not_configured'
      ? t('emailNotificationsNotConfigured')
      : t('emailNotificationsChecking');

  const refreshNotificationChannelStatuses = useCallback(async ({ signal, announce = false } = {}) => {
    if (!canManageSettings) return;
    setNotificationChannelStatusLoading(true);
    setNotificationChannelStatusError('');
    setNotificationChannelStatusAnnouncement('');
    setNotificationChannelStatuses(null);
    try {
      const channels = await fetchNotificationChannelStatuses(apiClient, { signal });
      setNotificationChannelStatuses(channels);
      setEmailVerificationStatus(channels.email.status);
      setEmailVerificationError('');
      if (announce) setNotificationChannelStatusAnnouncement('updated');
    } catch (issue) {
      if (signal?.aborted || issue.name === 'AbortError' || issue.name === 'CanceledError') return;
      const message = issue.response?.data?.error || issue.message || 'Notification channel status could not be checked.';
      setNotificationChannelStatusError(message);
      setEmailVerificationStatus(null);
      setEmailVerificationError(message);
    } finally {
      if (!signal?.aborted) setNotificationChannelStatusLoading(false);
    }
  }, [canManageSettings]);

  useEffect(() => {
    const route = new URL(currentPath || window.location.href, window.location.origin);
    const requestedTab = route.searchParams.get('tab');
    if (route.pathname.replace(/\/+$/, '') === '/admin/audit-logs') {
      setActiveTab('logs');
      return;
    }
    setActiveTab(SYSTEM_MANAGEMENT_TABS.some(({ id }) => id === requestedTab)
      && (requestedTab !== 'security' || canManageSecurity) ? requestedTab : 'general');
    let rememberedSection = null;
    try {
      rememberedSection = window.localStorage.getItem('eventhub-general-settings-section');
    } catch {
      rememberedSection = null;
    }
    const section = resolveGeneralSettingsSection(route.search, rememberedSection, setupStatuses);
    setSelectedGeneralSection(section);
    if (requestedTab === 'general' || !requestedTab) {
      route.searchParams.set('tab', 'general');
      route.searchParams.set('section', section);
      window.history.replaceState({}, '', `${route.pathname}${route.search}${route.hash}`);
    }
  }, [currentPath, canManageSecurity, setupStatuses]);

  useEffect(() => {
    if (activeTab !== 'general') return;
    generalSectionChipRefs.current[selectedGeneralSection]?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: 'smooth',
    });
  }, [activeTab, selectedGeneralSection]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    if (!canManageSettings) {
      setLoading(false);
      setError('System settings access is not available for this account.');
      return () => controller.abort();
    }
    if (DEMO_AUTH_ENABLED) {
      setError('System settings require a connected server and are unavailable in demo mode.');
      setLoading(false);
      return () => controller.abort();
    }

    api('/admin/settings', { signal: controller.signal }).then((response) => {
      if (!response.settings || typeof response.settings !== 'object') {
        throw new Error('The settings response was invalid.');
      }
      setSettings(response.settings);
      setSavedSettings(response.settings);
      setConfiguration(response.configuration || {});
      const updatedTimes = (Array.isArray(response.data) ? response.data : [])
        .map((item) => item.updated_at)
        .filter((value) => value && Number.isFinite(Date.parse(value)))
        .map((value) => Date.parse(value));
      setLastUpdated(updatedTimes.length ? new Date(Math.max(...updatedTimes)).toLocaleString() : '');
      setError('');
      return api('/admin/settings/general', { signal: controller.signal });
    }).then((generalResponse) => {
      if (Number.isInteger(generalResponse?.version)) setSettingsVersion(generalResponse.version);
      return api('/admin/settings/general/status', { signal: controller.signal });
    }).then((statusResponse) => {
      if (statusResponse?.data?.sections) setSetupStatuses(statusResponse.data.sections);
    }).catch((issue) => {
      if (issue.name !== 'AbortError') setError(issue.message || 'The settings could not be loaded.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [canManageSettings, reloadToken]);

  useEffect(() => {
    if (activeTab !== 'maintenance' || !canManageSettings) return undefined;
    const controller = new AbortController();
    setMaintenanceLoading(true);
    setMaintenanceError('');
    apiClient.get('/admin/settings/maintenance', { signal: controller.signal })
      .then(({ data }) => {
        const maintenance = data?.data;
        if (!maintenance || !Number.isInteger(maintenance.version)) {
          throw new Error('The maintenance settings response was invalid.');
        }
        if (controller.signal.aborted) return;
        const draft = maintenanceDraftFromResponse(maintenance);
        setMaintenanceData(maintenance);
        setMaintenanceDraft(draft);
        setMaintenanceSavedDraft(draft);
      })
      .catch((issue) => {
        if (!controller.signal.aborted) {
          setMaintenanceError(issue.response?.data?.error || issue.message || 'Maintenance settings could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setMaintenanceLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, canManageSettings, reloadToken]);

  useEffect(() => {
    if (activeTab !== 'maintenance' || !canManageSettings || !canManageBackups) return undefined;
    let stopped = false;
    let inFlight = false;
    let timer;
    const controller = new AbortController();
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      setBackupLoading(true);
      setBackupError('');
      try {
        const [statusResponse, jobsResponse] = await Promise.all([
          apiClient.get('/admin/backups/status', { signal: controller.signal }),
          apiClient.get('/admin/backups?page=1&pageSize=20', { signal: controller.signal }),
        ]);
        if (stopped) return;
        setBackupStatus(statusResponse.data?.data || null);
        setBackupJobs(jobsResponse.data?.data?.items || []);
      } catch (issue) {
        if (!stopped && issue.response?.status === 403) {
          setBackupStatus({
            available: false,
            missing: [],
            statusLine: 'Backup management permission is not assigned yet. Apply migration 076 on the TEST branch, then refresh this page.',
          });
          setBackupJobs([]);
          window.clearInterval(timer);
        } else if (!stopped) {
          setBackupError(issue.response?.data?.error || issue.message || 'Backup status could not be loaded.');
          window.clearInterval(timer);
        }
      } finally {
        inFlight = false;
        if (!stopped) setBackupLoading(false);
      }
    };
    load();
    timer = window.setInterval(load, 5000);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [activeTab, canManageSettings, canManageBackups, reloadToken]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.allSettled([
      apiClient.get('/version', { signal: controller.signal }),
      canManageSettings
        ? apiClient.get('/admin/system-info', { signal: controller.signal })
        : Promise.resolve({ data: null }),
      canManageSettings
        ? apiClient.get('/admin/settings/email-verification-status', { signal: controller.signal })
        : Promise.resolve({ data: null }),
    ]).then(([versionResult, systemInfoResult, verificationResult]) => {
      if (controller.signal.aborted) return;
      if (versionResult.status === 'fulfilled') {
        setSystemVersion(versionResult.value.data);
        setSystemVersionError('');
      } else {
        setSystemVersion(null);
        setSystemVersionError(versionResult.reason?.message || 'System version could not be loaded.');
      }
      if (systemInfoResult.status === 'fulfilled' && systemInfoResult.value.data) {
        setSystemInfo(systemInfoResult.value.data);
        setSystemInfoError('');
      } else if (canManageSettings) {
        setSystemInfo(null);
        setSystemInfoError(systemInfoResult.status === 'rejected'
          ? systemInfoResult.reason?.message || 'System information could not be loaded.'
          : 'System information is not reported.');
      }
      if (verificationResult.status === 'fulfilled' && verificationResult.value.data) {
        const verificationStatus = verificationResult.value.data?.emailStatus
          || (verificationResult.value.data?.emailVerificationConfigured ? 'configured' : 'not_configured');
        setEmailVerificationStatus(verificationStatus);
        setEmailVerificationError('');
      } else if (canManageSettings) {
        setEmailVerificationStatus(null);
        setEmailVerificationError(verificationResult.status === 'rejected'
          ? verificationResult.reason?.message || 'Email verification status could not be checked.'
          : 'Email verification status is not reported.');
      } else {
        setEmailVerificationStatus(null);
        setEmailVerificationError('');
      }
    });
    return () => controller.abort();
  }, [canManageSettings, reloadToken]);

  useEffect(() => {
    if (activeTab !== 'notifications' || !canManageSettings) return undefined;
    const controller = new AbortController();
    void refreshNotificationChannelStatuses({ signal: controller.signal });
    return () => controller.abort();
  }, [activeTab, canManageSettings, refreshNotificationChannelStatuses, reloadToken]);

  useEffect(() => {
    healthMountedRef.current = true;
    setFrontendInitialized(true);
    setFrontendCheckedAt(new Date().toISOString());
    void runSystemHealthCheck();
    const intervalId = window.setInterval(() => {
      setFrontendInitialized(true);
      setFrontendCheckedAt(new Date().toISOString());
      void runSystemHealthCheck();
    }, SYSTEM_HEALTH_REFRESH_INTERVAL_MS);
    return () => {
      healthMountedRef.current = false;
      window.clearInterval(intervalId);
      const activeRequest = healthRequestRef.current;
      healthRequestRef.current = null;
      activeRequest?.abort();
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'security' || !canManageSecurity) return undefined;
    const controller = new AbortController();
    setSecurityLoading(true);
    setSecurityError('');
    apiClient.get('/admin/settings/security', { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!data?.settings || !Array.isArray(data.sessions)) {
          throw new Error('The security settings response was invalid.');
        }
        setSecurityData(data);
        setSecurityDraft(data.settings);
      })
      .catch((issue) => {
        if (!controller.signal.aborted) {
          setSecurityError(issue.message || 'Security settings could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSecurityLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, canManageSecurity, reloadToken]);

  useEffect(() => {
    if (activeTab !== 'integrations' || !canManageSettings) return undefined;
    const controller = new AbortController();
    setIntegrationsLoading(true);
    setIntegrationsError('');
    setIntegrationResults({});
    apiClient.get('/admin/integrations', { signal: controller.signal })
      .then(({ data }) => {
        if (!Array.isArray(data?.data)) throw new Error('The integrations response was invalid.');
        if (!controller.signal.aborted) {
          setIntegrations(data.data);
          setIntegrationSummary(data.summary || {
            configured: data.data.filter((item) => item.configured).length,
            needsAttention: data.data.filter((item) => item.status === 'failed').length,
            notConfigured: data.data.filter((item) => !item.configured).length,
          });
        }
      })
      .catch((issue) => {
        if (!controller.signal.aborted) {
          setIntegrationsError(issue.message || 'Integration status could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIntegrationsLoading(false);
      });
    setDatabaseConnectionLoading(true);
    setDatabaseConnectionError('');
    apiClient.get('/admin/system/database', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setDatabaseConnection(data?.data || null);
      })
      .catch((issue) => {
        if (!controller.signal.aborted) {
          setDatabaseConnection(null);
          setDatabaseConnectionError(issue.response?.data?.error || issue.message || 'Database status could not be checked.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDatabaseConnectionLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, canManageSettings, reloadToken]);

  useEffect(() => {
    if (loading) return;
    const hash = window.location.hash.replace('#', '');
    if (!hash) return;
    document.getElementById(hash)?.scrollIntoView({ block: 'start' });
  }, [loading]);

  useEffect(() => {
    if (activeTab !== 'integrations'
      || integrationsLoading
      || window.location.hash !== '#integration-email') return undefined;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('integration-email')?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, integrationsLoading, integrations.length]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return undefined;
    function reportUnsavedChanges(event) {
      if (event.detail?.destination === 'logout') event.detail.hasUnsavedChanges = true;
    }
    window.addEventListener('eventhub-before-app-navigation', reportUnsavedChanges);
    return () => window.removeEventListener('eventhub-before-app-navigation', reportUnsavedChanges);
  }, [dirty]);

  function selectTab(tab) {
    setActiveTab(tab);
    setReauthAction(null);
    setReauthPassword('');
    setReauthError('');
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    if (tab === 'general') url.searchParams.set('section', selectedGeneralSection);
    else url.searchParams.delete('section');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function openEmailIntegration(event) {
    event.preventDefault();
    selectTab('integrations');
    const url = new URL(window.location.href);
    url.hash = 'integration-email';
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function selectGeneralSection(sectionId, { focusHeading = false, historyMode = 'push' } = {}) {
    if (!GENERAL_SETTINGS_SECTIONS.some(({ id }) => id === sectionId)) return;
    setSelectedGeneralSection(sectionId);
    setActiveTab('general');
    try {
      window.localStorage.setItem('eventhub-general-settings-section', sectionId);
    } catch {
      setError('The selected settings section could not be remembered on this device.');
    }
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'general');
    url.searchParams.set('section', sectionId);
    if (historyMode === 'push') window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`);
    else window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    if (focusHeading) {
      window.requestAnimationFrame(() => generalSectionHeadingRefs.current[sectionId]?.focus());
    }
  }

  function handleGeneralSectionKeyDown(event, sectionId) {
    const currentIndex = GENERAL_SETTINGS_SECTIONS.findIndex(({ id }) => id === sectionId);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % GENERAL_SETTINGS_SECTIONS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + GENERAL_SETTINGS_SECTIONS.length) % GENERAL_SETTINGS_SECTIONS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = GENERAL_SETTINGS_SECTIONS.length - 1;
    else return;
    event.preventDefault();
    const nextSectionId = GENERAL_SETTINGS_SECTIONS[nextIndex].id;
    selectGeneralSection(nextSectionId, { focusHeading: true });
  }

  async function refreshGeneralSetupStatuses() {
    try {
      const response = await api('/admin/settings/general/status');
      if (!response?.data?.sections || typeof response.data.sections !== 'object') {
        throw new Error('The setup status response was invalid.');
      }
      setSetupStatuses(response.data.sections);
      setGeneralSectionErrors({});
      return true;
    } catch (issue) {
      setError(`Settings were saved, but setup statuses could not be refreshed: ${issue.message || 'Unknown error.'}`);
      return false;
    }
  }

  function focusGeneralSettingsField(field, sectionId) {
    window.requestAnimationFrame(() => {
      const controls = Array.from(settingsFormRef.current?.querySelectorAll('input, select, textarea') || []);
      const target = controls.find((control) => control.name === field || control.dataset.settingKey === field);
      (target || generalSectionHeadingRefs.current[sectionId])?.focus();
    });
  }

  function reportGeneralSettingsValidation(issue) {
    const details = Array.isArray(issue.details) && issue.details.length
      ? issue.details
      : issue.field ? [{ field: issue.field, message: issue.message }] : [];
    const errorsBySection = {};
    for (const detail of details) {
      const sectionId = getGeneralSettingsSectionForField(detail.field);
      if (sectionId) errorsBySection[sectionId] = true;
    }
    setGeneralSectionErrors(errorsBySection);
    const firstDetail = details.find(({ field }) => getGeneralSettingsSectionForField(field));
    const firstSection = firstDetail ? getGeneralSettingsSectionForField(firstDetail.field) : null;
    if (firstSection) {
      selectGeneralSection(firstSection, { historyMode: 'replace' });
      focusGeneralSettingsField(firstDetail.field, firstSection);
    }
    const validationDetails = details.map(({ field, message }) => `${field}: ${message}`).join(' ');
    setError(validationDetails || issue.message || 'The settings could not be saved.');
  }

  async function submitBackupCreate(event) {
    event?.preventDefault();
    if (!backupPassword) return;
    setBackupAction('creating');
    setBackupError('');
    try {
      await apiClient.post('/admin/backups', { currentPassword: backupPassword });
      setBackupPassword('');
      setBackupAction(null);
      setReloadToken((value) => value + 1);
    } catch (issue) {
      setBackupError(issue.response?.data?.error || 'Backup could not be started.');
      setBackupAction(null);
    }
  }

  function refreshSystemManagement() {
    if (dirty && !window.confirm('Discard unsaved settings and refresh system data?')) return;
    setFrontendInitialized(true);
    setFrontendCheckedAt(new Date().toISOString());
    void runSystemHealthCheck();
    setReloadToken((value) => value + 1);
  }

  async function runSystemHealthCheck() {
    if (healthRequestRef.current) return;
    const controller = new AbortController();
    healthRequestRef.current = controller;
    setHealthRefreshing(true);
    const recordHealthResponse = (data) => {
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        setSystemHealth(null);
        setBackendReachable(false);
        setSystemHealthError('The health endpoint returned an invalid response.');
        setHealthCheckedAt(new Date().toISOString());
        return;
      }
      const hasHealthStatus = typeof data.backend?.connected === 'boolean'
        || typeof data.databaseConnection?.connected === 'boolean'
        || ['connected', 'unavailable'].includes(data.database);
      if (!hasHealthStatus) {
        setSystemHealth(null);
        setBackendReachable(false);
        setSystemHealthError('The health endpoint returned an invalid response.');
        setHealthCheckedAt(new Date().toISOString());
        return;
      }
      const databaseConnected = typeof data.databaseConnection?.connected === 'boolean'
        ? data.databaseConnection.connected
        : data.database === 'connected' ? true : data.database === 'unavailable' ? false : null;
      setSystemHealth(data);
      setBackendReachable(typeof data.backend?.connected === 'boolean'
        ? data.backend.connected
        : true);
      setSystemHealthError(databaseConnected === null
        ? 'The health endpoint did not report database status.'
        : '');
      setHealthCheckedAt(typeof data.timestamp === 'string' && Number.isFinite(Date.parse(data.timestamp))
        ? new Date(data.timestamp).toISOString()
        : new Date().toISOString());
    };
    try {
      const { data } = await apiClient.get('/health', {
        signal: controller.signal,
        timeout: SYSTEM_HEALTH_TIMEOUT_MS,
        validateStatus: () => true,
      });
      if (healthMountedRef.current) recordHealthResponse(data);
    } catch (issue) {
      if (!healthMountedRef.current) return;
      const responseData = issue.response?.data;
      if (responseData && typeof responseData === 'object') {
        recordHealthResponse(responseData);
      } else {
        setSystemHealth(null);
        setBackendReachable(false);
        setSystemHealthError(issue.code === 'ECONNABORTED' || controller.signal.aborted
          ? 'The backend health check timed out.'
          : issue.message || 'The backend health check could not be reached.');
        setHealthCheckedAt(new Date().toISOString());
      }
    } finally {
      if (healthRequestRef.current === controller) {
        healthRequestRef.current = null;
        if (healthMountedRef.current) setHealthRefreshing(false);
      }
    }
  }

  function beginReauthAction(action) {
    setReauthAction(action);
    setReauthPassword('');
    setReauthError('');
    setSecurityNotice('');
  }

  async function copyIntegrationText(value, label) {
    try {
      await window.navigator.clipboard.writeText(value);
      setIntegrationCopyNotice(`${label} copied.`);
    } catch {
      setIntegrationCopyNotice('Clipboard access was unavailable. Select and copy the text manually.');
    }
  }

  function cancelReauthAction() {
    setReauthAction(null);
    setReauthPassword('');
    setReauthError('');
  }

  async function submitReauthenticatedAction(event) {
    event.preventDefault();
    if (!reauthAction || !reauthPassword || securitySaving) return;
    setSecuritySaving(true);
    setReauthError('');
    setSecurityError('');
    try {
      if (reauthAction.type === 'security-save') {
        const { data } = await apiClient.put('/admin/settings/security', {
          ...securityDraft,
          version: securityData?.version,
          currentPassword: reauthPassword,
        });
        if (!data?.settings || typeof data.settings !== 'object') {
          throw new Error('The saved security settings response was invalid.');
        }
        setSecurityData((current) => ({ ...current, settings: data.settings, version: data.version }));
        setSecurityDraft(data.settings);
        setSecurityNotice('Security settings saved.');
      } else if (reauthAction.type === 'revoke-sessions') {
        const { data } = await apiClient.post('/admin/settings/security/sessions/revoke-others', {
          currentPassword: reauthPassword,
        });
        const refreshed = await apiClient.get('/admin/settings/security');
        if (!refreshed.data?.settings || !Array.isArray(refreshed.data.sessions)) {
          throw new Error('The refreshed security session response was invalid.');
        }
        setSecurityData(refreshed.data);
        setSecurityDraft(refreshed.data.settings);
        setSecurityNotice(`${Number(data?.revokedCount || 0)} other active session${data?.revokedCount === 1 ? '' : 's'} revoked.`);
      } else if (['integration-test', 'integration-email-test'].includes(reauthAction.type)) {
        const integration = reauthAction.integration;
        const sendEmail = reauthAction.type === 'integration-email-test';
        const endpoint = sendEmail
          ? '/admin/integrations/email/send-test'
          : `/admin/integrations/${encodeURIComponent(integration)}/test`;
        try {
          const { data } = await apiClient.post(endpoint, {
            currentPassword: reauthPassword,
          });
          setIntegrationResults((current) => ({
            ...current,
            [integration]: {
              status: data?.status || 'working',
              message: data?.message || 'The integration test completed.',
              testedAt: data?.testedAt || new Date().toISOString(),
              durationMs: data?.durationMs,
            },
          }));
        } catch (issue) {
          if (issue.response?.status === 401) throw issue;
          setIntegrationResults((current) => ({
            ...current,
            [integration]: {
              status: issue.response?.data?.status || 'failed',
              message: issue.response?.data?.error || issue.message || 'The integration test failed.',
              testedAt: issue.response?.data?.testedAt || new Date().toISOString(),
              durationMs: issue.response?.data?.durationMs,
            },
          }));
        }
        setReloadToken((value) => value + 1);
      }
      setReauthAction(null);
      setReauthPassword('');
    } catch (issue) {
      const validationDetails = Array.isArray(issue.response?.data?.details)
        ? issue.response.data.details.map(({ field, message }) => `${field}: ${message}`).join(' ')
        : '';
      setReauthError(validationDetails || issue.response?.data?.error || issue.message || 'The requested action failed.');
    } finally {
      setSecuritySaving(false);
    }
  }

  function submitSettingsForm() {
    settingsFormRef.current?.requestSubmit();
  }

  function discardSettingsChanges() {
    if (!dirty || !window.confirm('Discard all unsaved system settings changes?')) return;
    setSettings(savedSettings);
    setOfficeCoordinateErrors({});
    setError('');
    setNotice('');
  }

  function changeSetting(key, value) {
    if (key === 'branding_logo_url') setLogoPreviewError(false);
    setSettings((current) => ({ ...current, [key]: value }));
    const sectionId = getGeneralSettingsSectionForField(key);
    if (sectionId) {
      setGeneralSectionErrors((current) => ({ ...current, [sectionId]: false }));
    }
    if (key === 'office_latitude' || key === 'office_longitude') {
      setOfficeCoordinateErrors({});
    }
    setNotice('');
    setError('');
  }

  async function uploadBrandLogo(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (setupStatuses.storage !== 'configured') {
      setError('Logo uploads are unavailable while Cloudflare R2 is not configured. You can use an HTTPS logo URL instead.');
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPG, PNG, or WebP logo image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Logo images must be 2 MB or smaller.');
      return;
    }
    setLogoUploading(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.append('logo', file);
      const response = await apiClient.post('/admin/settings/logo', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const uploadedUrl = response.data?.data?.branding_logo_url;
      if (!uploadedUrl) throw new Error('The logo upload response was invalid.');
      setLogoPreviewError(false);
      setSettings((current) => ({ ...current, branding_logo_url: uploadedUrl }));
      setNotice('Logo uploaded to secure storage.');
    } catch (issue) {
      setError(issue.response?.data?.error || issue.message || 'The logo could not be uploaded.');
    } finally {
      setLogoUploading(false);
    }
  }

  function changePlatformStatus(status) {
    setSettings((current) => ({ ...current, platform_status: status, maintenance_mode: status === 'maintenance' }));
    setNotice('');
    setError('');
  }

  function changeMaintenanceMode(enabled) {
    setSettings((current) => ({
      ...current,
      maintenance_mode: enabled,
      platform_status: enabled ? 'maintenance' : current.platform_status === 'maintenance' ? 'open' : current.platform_status,
    }));
    setNotice('');
    setError('');
  }

  function changePublicRegistration(enabled) {
    if (!enabled && !window.confirm('New public sign-ups will be rejected by the server. Existing users are not affected.')) return;
    changeSetting('public_registration_enabled', enabled);
  }

  function validateOfficeCoordinates(requireCoordinates = false) {
    const latitudeText = String(settings.office_latitude ?? '').trim();
    const longitudeText = String(settings.office_longitude ?? '').trim();
    const coordinateErrors = {};
    if (Boolean(latitudeText) !== Boolean(longitudeText)
      || (requireCoordinates && !latitudeText && !longitudeText)) {
      coordinateErrors.office_latitude = t('officeCoordinatesBothRequired');
      coordinateErrors.office_longitude = t('officeCoordinatesBothRequired');
    }
    if (latitudeText) {
      const latitude = Number(latitudeText);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
        coordinateErrors.office_latitude = t('latitudeInvalid');
      }
    }
    if (longitudeText) {
      const longitude = Number(longitudeText);
      if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        coordinateErrors.office_longitude = t('longitudeInvalid');
      }
    }
    setOfficeCoordinateErrors(coordinateErrors);
    return {
      latitudeText,
      longitudeText,
      errors: coordinateErrors,
      valid: Object.keys(coordinateErrors).length === 0,
    };
  }

  async function saveSettings(event) {
    event?.preventDefault();
    if (!dirty || saving) return;
    const coordinates = validateOfficeCoordinates();
    if (!coordinates.valid) {
      setGeneralSectionErrors((current) => ({ ...current, office: true }));
      selectGeneralSection('office', { historyMode: 'replace' });
      focusGeneralSettingsField(
        Object.keys(coordinates.errors)[0] || 'office_latitude',
        'office',
      );
      return;
    }
    const officeHasDetails = Boolean(
      String(settings.office_name ?? '').trim()
      || String(settings.support_address ?? '').trim()
      || String(settings.office_directions_url ?? '').trim(),
    );
    if (officeLocationDirty && officeHasDetails && !coordinates.latitudeText && !coordinates.longitudeText) {
      const requiredCoordinates = validateOfficeCoordinates(true);
      if (!requiredCoordinates.valid) {
        setGeneralSectionErrors((current) => ({ ...current, office: true }));
        selectGeneralSection('office', { historyMode: 'replace' });
        focusGeneralSettingsField(Object.keys(requiredCoordinates.errors)[0] || 'office_latitude', 'office');
        return;
      }
    }
    const changedConsequential = consequentialKeys.filter((key) => JSON.stringify(settings[key]) !== JSON.stringify(savedSettings?.[key]));
    const confirmConsequential = changedConsequential.length > 0;
    if (confirmConsequential && !window.confirm(`Apply consequential settings changes (${changedConsequential.join(', ')})?`)) return;
    const registrationChanged = ['public_registration_enabled', 'default_registration_role']
      .some((key) => JSON.stringify(settings[key]) !== JSON.stringify(savedSettings?.[key]));
    let registrationPassword = '';
    if (registrationChanged) {
      registrationPassword = window.prompt('Confirm registration settings with your current administrator password:');
      if (!registrationPassword) return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const changedSettings = Object.fromEntries(
        Object.keys(settings)
          .filter((key) => JSON.stringify(settings[key]) !== JSON.stringify(savedSettings?.[key]))
          .filter((key) => !['notify_admin_user_registrations', 'notify_admin_vendor_applications', 'notify_admin_complaints'].includes(key))
          .map((key) => [key, key.includes('office_latitude') || key.includes('office_longitude')
            ? (String(settings[key] ?? '').trim() ? Number(settings[key]) : '')
            : settings[key]])
      );
      const response = await api('/admin/settings/general', {
        method: 'PUT',
        body: JSON.stringify({
          ...changedSettings,
          ...(registrationPassword ? { currentPassword: registrationPassword } : {}),
          expectedVersion: settingsVersion,
        }),
      });
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('The settings response was invalid.');
      }
      if (Number.isInteger(response.version)) setSettingsVersion(response.version);
      setSettings((current) => ({ ...current, ...response.data }));
      setSavedSettings((current) => ({ ...(current || {}), ...response.data }));
      setLastUpdated(new Date().toLocaleString());
      setNotice(t('settingsSavedSuccessfully'));
      await refreshGeneralSetupStatuses();
      window.dispatchEvent(new CustomEvent('eventflow-settings-updated', { detail: response.data }));
    } catch (issue) {
      reportGeneralSettingsValidation(issue);
    } finally {
      setSaving(false);
    }
  }

  async function saveOfficeLocationSettings() {
    if (!officeLocationDirty || saving) return;
    const coordinates = validateOfficeCoordinates(true);
    if (!coordinates.valid) {
      setGeneralSectionErrors((current) => ({ ...current, office: true }));
      focusGeneralSettingsField(Object.keys(coordinates.errors)[0] || 'office_latitude', 'office');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await api('/admin/settings/office-location', {
        method: 'PUT',
        body: JSON.stringify({
          office_name: settings.office_name,
          support_address: settings.support_address,
          office_directions_url: settings.office_directions_url,
          latitude: Number(coordinates.latitudeText),
          longitude: Number(coordinates.longitudeText),
        }),
      });
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('The saved office location response was invalid.');
      }
      const savedOfficeSettings = Object.fromEntries(
        officeSettingKeys.map((key) => [key, response.data[key]]),
      );
      setSettings((current) => ({ ...current, ...savedOfficeSettings }));
      setSavedSettings(response.data);
      setLastUpdated(new Date().toLocaleString());
      setNotice(t('officeLocationSettingsSaved'));
      await refreshGeneralSetupStatuses();
      window.dispatchEvent(new CustomEvent('eventflow-settings-updated', { detail: response.data }));
    } catch (issue) {
      setError(issue.message || t('failedToSaveSettings'));
    } finally {
      setSaving(false);
    }
  }

  async function clearOfficeLocation() {
    if (!window.confirm('Clear the saved office location?')) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api('/admin/settings/office-location', { method: 'DELETE' });
      setSettings((current) => ({
        ...current,
        office_name: '',
        support_address: '',
        office_latitude: '',
        office_longitude: '',
        office_directions_url: '',
      }));
      setSavedSettings((current) => ({
        ...(current || {}),
        office_name: '',
        support_address: '',
        office_latitude: '',
        office_longitude: '',
        office_directions_url: '',
      }));
      setOfficeCoordinateErrors({});
      setNotice('Office location cleared.');
      await refreshGeneralSetupStatuses();
    } catch (issue) {
      setError(issue.message || 'The office location could not be cleared.');
    } finally {
      setSaving(false);
    }
  }

  function normalizeEthiopianPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (/^(251)?9\d{8}$/.test(digits)) {
      return digits.startsWith('251') ? `+${digits}` : `+251${digits}`;
    }
    if (/^(251)?7\d{8}$/.test(digits)) {
      return digits.startsWith('251') ? `+${digits}` : `+251${digits}`;
    }
    if (/^(251)?0[79]\d{8}$/.test(digits)) {
      const national = digits.replace(/^251/, '');
      return `+251${national.slice(1)}`;
    }
    return String(value || '').trim();
  }

  function parseSocialLinks(value) {
    try {
      const parsed = JSON.parse(value || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function updateSocialLinks(rows) {
    changeSetting('social_links', JSON.stringify(rows));
  }

  const textField = (key, label, options = {}) => (
    <label className="field" key={key}>
      <span>{t(label)}</span>
      {options.multiline
          ? <textarea name={key} data-setting-key={key} rows={options.rows || 3} maxLength={options.maxLength} value={settings[key] ?? ''} disabled={saving} onChange={(event) => changeSetting(key, event.target.value)} />
          : <input name={key} data-setting-key={key} type={options.type || 'text'} maxLength={options.maxLength} value={settings[key] ?? ''} disabled={saving} onChange={(event) => changeSetting(key, event.target.value)} />}
    </label>
  );

  return (
    <section className="system-management-page" aria-labelledby="system-management-title">
      <header className="system-management-header">
        <div className="system-management-title">
          <span className="system-management-title-icon" aria-hidden="true"><Settings size={19} /></span>
          <div>
            <p className="eyebrow">Administrator Dashboard</p>
            <h1 id="system-management-title">System Management</h1>
            <p className="muted">Manage platform settings, access controls, integrations, and system activity.</p>
          </div>
        </div>
        <div className="system-management-header-actions">
          <span className={`system-management-save-state ${dirty ? 'is-dirty' : ''}`} role="status">
            {saving ? 'Saving changes…' : dirty ? 'Unsaved changes' : lastUpdated ? `Last updated ${lastUpdated}` : 'Settings are up to date'}
          </span>
          <button className="button secondary" type="button" disabled={saving || loading} onClick={refreshSystemManagement}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
          <button className="button secondary" type="button" disabled={saving || !dirty} onClick={discardSettingsChanges}>
            Reset Changes
          </button>
          <button className="button" type="button" disabled={saving || loading || !dirty || !isSettingsTab} onClick={submitSettingsForm}>
            {saving ? t('saving') : t('saveChanges')}
          </button>
        </div>
      </header>
      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && (settings || canManageSettings || activeTab !== 'logs') && <div className="alert error" role="alert"><strong>{t('failedToSaveSettings')}</strong> {error}
        {!settings && !DEMO_AUTH_ENABLED && <button className="text-link" type="button" onClick={() => setReloadToken((value) => value + 1)}>Retry</button>}
      </div>}
      <div className="system-status-grid" aria-label="Current system status">
        {[
          {
            title: 'System Status',
            value: healthRefreshing ? 'Checking…' : backendReachable === true ? 'Connected' : backendReachable === false ? 'Disconnected' : 'Checking…',
            detail: backendReachable === true
              ? 'The backend responded to its health check.'
              : backendReachable === false
                ? systemHealthError || 'The backend API could not be reached.'
                : 'Waiting for the first backend health check.',
            checkedAt: healthCheckedAt,
            icon: Server,
            state: healthRefreshing ? 'loading' : backendReachable === true ? 'success' : backendReachable === false ? 'error' : 'loading',
          },
          {
            title: 'Database',
            value: healthRefreshing
              ? 'Checking…'
              : backendReachable === false
                ? 'Unavailable'
                : systemHealth?.databaseConnection?.connected === true || systemHealth?.database === 'connected'
                  ? 'Connected'
                  : systemHealth?.databaseConnection?.connected === false || systemHealth?.database === 'unavailable'
                    ? 'Disconnected'
                    : 'Unknown',
            detail: backendReachable === false
              ? 'Unavailable until the backend can be reached.'
              : systemHealth?.databaseConnection?.connected === true || systemHealth?.database === 'connected'
                ? `${systemHealth?.databaseConnection?.provider || 'Database'} connection verified${systemHealth?.databaseConnection?.environmentMode ? ` (${systemHealth.databaseConnection.environmentMode})` : ''}.`
                : systemHealth?.databaseConnection?.connected === false || systemHealth?.database === 'unavailable'
                  ? `${systemHealth?.databaseConnection?.provider || 'Database'} health check failed.`
                  : systemHealthError || 'Waiting for a database health result.',
            checkedAt: healthCheckedAt,
            icon: Database,
            state: healthRefreshing
              ? 'loading'
              : backendReachable === false
                ? 'neutral'
                : systemHealth?.databaseConnection?.connected === true || systemHealth?.database === 'connected'
                  ? 'success'
                  : systemHealth?.databaseConnection?.connected === false || systemHealth?.database === 'unavailable'
                    ? 'error'
                    : 'neutral',
          },
          {
            title: 'API Status',
            value: healthRefreshing ? 'Checking…' : systemInfo?.api?.status === 'operational' && backendReachable === true ? 'Operational' : backendReachable === false ? 'Unavailable' : 'Checking…',
            detail: backendReachable === true ? 'Health endpoint response verified.' : backendReachable === false ? 'The backend health endpoint is unavailable.' : 'Waiting for API health response.',
            checkedAt: healthCheckedAt,
            icon: MonitorSmartphone,
            state: healthRefreshing ? 'loading' : systemInfo?.api?.status === 'operational' && backendReachable === true ? 'success' : backendReachable === false ? 'error' : 'loading',
          },
          {
            title: 'Active Integrations',
            value: !canManageSettings
              ? 'Restricted'
              : configuration
              ? `${[
                configuration.payments?.configured,
                configuration.notifications?.email?.configured,
                configuration.notifications?.inApp?.configured,
              ].filter(Boolean).length} configured`
              : 'Checking…',
            detail: canManageSettings ? 'Based on configured provider metadata' : 'Requires settings access',
            icon: Puzzle,
            state: !canManageSettings ? 'neutral' : configuration ? 'neutral' : 'loading',
          },
          {
            title: 'System Version',
            value: systemVersion?.commit && systemVersion.commit !== 'unknown'
              ? systemVersion.commit.slice(0, 7)
              : systemVersion ? 'Not reported' : systemVersionError ? 'Unavailable' : 'Checking…',
            detail: systemVersion?.environment ? `Environment: ${systemVersion.environment}` : systemVersionError || 'Deployment revision',
            icon: Info,
            state: systemVersion?.commit && systemVersion.commit !== 'unknown'
              ? 'neutral'
              : systemVersion ? 'warning' : systemVersionError ? 'error' : 'loading',
          },
        ].map(({ title, value, detail, icon: Icon, state, checkedAt }) => (
          <article className={`system-status-card is-${state}`} key={title}>
            <span className="system-status-icon" aria-hidden="true"><Icon size={22} /></span>
            <div className="system-status-card-content">
              <span className="system-status-card-label" title={title}>{title}</span>
              <strong className={`system-status-card-value ${value === 'Not reported' ? 'is-muted' : ''}`}>
                <span className="system-status-indicator" aria-hidden="true" />
                <span>{value}</span>
              </strong>
              <small className="system-status-card-detail">{detail}</small>
              {checkedAt !== undefined && <time className="system-status-card-checked-at" dateTime={checkedAt || undefined}>
                {checkedAt ? `Last checked ${new Date(checkedAt).toLocaleString()}` : 'Not checked yet'}
              </time>}
            </div>
          </article>
        ))}
      </div>
      <nav className="system-management-tabs" aria-label="System management sections" role="tablist">
        {visibleTabs.map(({ id, label, icon: Icon }) => (
          <button
            className={`system-management-tab ${activeTab === id ? 'is-active' : ''}`}
            type="button"
            role="tab"
            id={`system-management-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls="system-management-panel"
            key={id}
            onClick={() => selectTab(id)}
          >
            <Icon size={15} aria-hidden="true" />{label}
          </button>
        ))}
      </nav>
      <div className="system-management-workspace"
        id="system-management-panel"
        role="tabpanel"
        aria-labelledby={`system-management-tab-${activeTab}`}
      >
      {activeTab === 'general' && (
        <>
        <div className="general-setup-checklist" role="tablist" aria-label="General settings sections">
          {GENERAL_SETTINGS_SECTIONS.map((section) => {
            const { id: sectionId, label } = section;
            const Icon = {
              platform: Building2,
              office: MapPin,
              contact: Phone,
              booking: CalendarDays,
              vendors: Store,
              payments: Wallet,
              registration: ShieldCheck,
            }[sectionId];
            const status = setupStatuses[sectionId] || 'not_configured';
            const StatusIcon = status === 'configured' ? CircleCheck : status === 'attention' ? Info : Circle;
            const dirtySection = getGeneralSettingsSectionDirty(sectionId, settings, savedSettings);
            const sectionHasError = Boolean(generalSectionErrors[sectionId]);
            return (
              <button
                type="button"
                className={`general-setup-chip is-${status} ${selectedGeneralSection === sectionId ? 'is-active' : ''} ${sectionHasError ? 'has-error' : ''}`}
                key={sectionId}
                id={`general-section-tab-${sectionId}`}
                role="tab"
                aria-selected={selectedGeneralSection === sectionId}
                aria-current={selectedGeneralSection === sectionId ? 'true' : undefined}
                aria-controls={`general-section-${sectionId}`}
                aria-label={`${label}, ${getGeneralSettingsStatusLabel(status)}${dirtySection ? ', unsaved changes' : ''}${sectionHasError ? ', validation error' : ''}`}
                ref={(element) => { generalSectionChipRefs.current[sectionId] = element; }}
                onClick={(event) => selectGeneralSection(sectionId, { focusHeading: event.detail === 0 })}
                onKeyDown={(event) => handleGeneralSectionKeyDown(event, sectionId)}
              >
                <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
                <span className="general-setup-chip-label">{label}</span>
                <strong><StatusIcon size={15} strokeWidth={2} aria-hidden="true" />{getGeneralSettingsStatusLabel(status)}</strong>
                {dirtySection && <i className="general-unsaved-dot" aria-label="Unsaved" title="Unsaved changes" />}
                {sectionHasError && <span className="general-section-error-indicator" aria-label="Validation error">!</span>}
              </button>
            );
          })}
        </div>
        <span className="visually-hidden" aria-live="polite">{GENERAL_SETTINGS_SECTIONS.find(({ id }) => id === selectedGeneralSection)?.title} section</span>
        </>
      )}
      <div className="system-management-panel">
      {activeTab === 'logs' ? (
        <AdminAuditLogs />
      ) : activeTab === 'security' ? (
        <div className="system-security-layout">
          {securityError && <div className="alert error" role="alert">{securityError}<button type="button" className="button secondary" onClick={() => setReloadToken((value) => value + 1)}>Retry</button></div>}
          {securityNotice && <div className="alert success" role="status">{securityNotice}</div>}
          {securityLoading ? (
            <div className="system-settings-load-state" role="status"><span className="spinner" /> Loading security settings…</div>
          ) : securityData && securityDraft ? (
            <>
              <article className="panel system-settings-card">
                <h3>Security policy</h3>
                <p className="settings-readonly-note">These policies are validated and saved by the administrator security API. Changes require your current password.</p>
                <div className="system-settings-fields">
                  <label className="field"><span>Administrator session timeout (minutes)</span><input type="number" min="5" max="1440" value={securityDraft.admin_session_timeout_minutes ?? ''} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, admin_session_timeout_minutes: Number(event.target.value) }))} /></label>
                  <label className="field"><span>Minimum password length</span><input type="number" min="8" max="64" value={securityDraft.security_password_min_length ?? ''} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, security_password_min_length: Number(event.target.value) }))} /></label>
                  <label className="field"><span>Maximum password length</span><input type="number" min="8" max="72" value={securityDraft.security_password_max_length ?? ''} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, security_password_max_length: Number(event.target.value) }))} /></label>
                  <label className="field"><span>Maximum failed login attempts</span><input type="number" min="3" max="20" value={securityDraft.security_max_failed_login_attempts ?? ''} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, security_max_failed_login_attempts: Number(event.target.value) }))} /></label>
                  <label className="field"><span>Lockout duration (minutes)</span><input type="number" min="1" max="1440" value={securityDraft.security_lockout_duration_minutes ?? ''} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, security_lockout_duration_minutes: Number(event.target.value) }))} /></label>
                  {[
                    ['security_require_uppercase', 'Require uppercase letters'],
                    ['security_require_lowercase', 'Require lowercase letters'],
                    ['security_require_number', 'Require a number'],
                    ['security_require_special', 'Require a special character'],
                  ].map(([key, label]) => (
                    <label className="settings-toggle" key={key}>
                      <span><strong>{label}</strong></span>
                      <input type="checkbox" checked={Boolean(securityDraft[key])} disabled={securitySaving} onChange={(event) => setSecurityDraft((current) => ({ ...current, [key]: event.target.checked }))} />
                    </label>
                  ))}
                </div>
                <div className="system-settings-actions">
                  {securityDirty && <span className="muted" role="status">Unsaved security changes</span>}
                  <button type="button" className="button secondary" disabled={!securityDirty || securitySaving} onClick={() => setSecurityDraft(securityData.settings)}>Discard</button>
                  <button type="button" className="button" disabled={!securityDirty || securitySaving} onClick={() => beginReauthAction({ type: 'security-save' })}>Save security policy</button>
                </div>
              </article>
              <article className="panel system-settings-card">
                <h3>Active administrator sessions</h3>
                <p className="settings-readonly-note">Session identifiers and credentials are not exposed. The current session is retained when revoking other sessions.</p>
                <div className="system-security-sessions">
                  {securityData.sessions.map((session) => (
                    <div className="system-security-session" key={session.id}>
                      <strong>{session.device || 'Unknown device'}{session.current && <span className="system-security-current">Current session</span>}</strong>
                      <span>IP: {session.ip || 'Not reported'}</span>
                      <span>Created: {session.createdAt ? new Date(session.createdAt).toLocaleString() : 'Not reported'}</span>
                      <span>Last active: {session.lastActiveAt ? new Date(session.lastActiveAt).toLocaleString() : 'Not reported'}</span>
                      <span>Expires: {session.expiresAt ? new Date(session.expiresAt).toLocaleString() : 'Not reported'}</span>
                    </div>
                  ))}
                  {!securityData.sessions.length && <p className="settings-readonly-note">No active administrator sessions were reported.</p>}
                </div>
                <button type="button" className="button secondary" disabled={securitySaving || !securityData.sessions.some((session) => !session.current)} onClick={() => beginReauthAction({ type: 'revoke-sessions' })}>Revoke other sessions</button>
              </article>
              <article className="panel system-settings-card">
                <h3>Additional security controls</h3>
                <div className="settings-status-row"><span>Two-factor authentication</span><strong>{securityData.twoFactorAvailable ? 'Available' : 'Not available'}</strong></div>
                {securityData.securityFacts && (
                  <>
                    <div className="settings-status-row"><span>Account and IP lockout</span><strong>{securityData.securityFacts.accountAndIpLockout ? 'Enabled' : 'Disabled'}</strong></div>
                    <div className="settings-status-row"><span>Password hashing</span><strong>{securityData.securityFacts.passwordHashing}</strong></div>
                    <div className="settings-status-row"><span>Session cookies</span><strong>{securityData.securityFacts.httpOnlyCookies ? `HTTP-only · ${securityData.securityFacts.cookieSameSite}` : 'Unavailable'}</strong></div>
                    <div className="settings-status-row"><span>Security audit logging</span><strong>{securityData.securityFacts.auditLogging ? 'Enabled' : 'Disabled'}</strong></div>
                  </>
                )}
                <p className="settings-readonly-note">This deployment does not expose a two-factor enrollment or enforcement API.</p>
              </article>
            </>
          ) : (
            <div className="system-settings-load-state" role="status">Security settings are unavailable for this account.</div>
          )}
          {reauthAction && (
            <div className="system-reauth-backdrop" role="presentation">
              <form className="panel system-reauth-dialog" role="dialog" aria-modal="true" aria-labelledby="system-reauth-title" onSubmit={submitReauthenticatedAction}>
                <h3 id="system-reauth-title">Confirm with your current password</h3>
                <p className="settings-readonly-note">Your password is sent only to the authenticated administrator endpoint and is not stored.</p>
                <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} required maxLength={256} /></label>
                {reauthError && <p className="system-inline-error" role="alert">{reauthError}</p>}
                <div className="system-settings-actions">
                  <button type="button" className="button secondary" disabled={securitySaving} onClick={cancelReauthAction}>Cancel</button>
                  <button type="submit" className="button" disabled={securitySaving || !reauthPassword}>{securitySaving ? 'Confirming…' : 'Confirm'}</button>
                </div>
              </form>
            </div>
          )}
        </div>
      ) : activeTab === 'integrations' ? (
        <div className="system-integrations-page">
          <header className="system-integrations-heading">
            <div>
              <h3>Integrations</h3>
              <p>External services used by the platform. Credentials are managed in the server environment and never shown here.</p>
            </div>
            <button type="button" className="button secondary" disabled={integrationsLoading} onClick={() => setReloadToken((value) => value + 1)}>
              <RefreshCw size={16} />{integrationsLoading ? 'Refreshing…' : 'Refresh status'}
            </button>
          </header>
          {integrationsError && <div className="alert error" role="alert">{integrationsError}<button type="button" className="button secondary" onClick={() => setReloadToken((value) => value + 1)}>Retry</button></div>}
          {integrationCopyNotice && <p className="system-integration-live-note" role="status">{integrationCopyNotice}</p>}
          <div className="system-integration-summary" aria-label="Integration status summary">
            {[
              ['configured', 'Configured', integrationSummary.configured],
              ['attention', 'Needs attention', integrationSummary.needsAttention],
              ['not_configured', 'Not configured', integrationSummary.notConfigured],
            ].map(([filter, title, count]) => (
              <button
                type="button"
                key={filter}
                className={`system-integration-summary-card is-${filter}${integrationFilter === filter ? ' is-selected' : ''}`}
                aria-pressed={integrationFilter === filter}
                onClick={() => setIntegrationFilter(integrationFilter === filter ? 'all' : filter)}
              >
                <span>{title}</span><strong>{count}</strong>
              </button>
            ))}
          </div>
          {integrationsLoading && !integrations.length
            ? <div className="system-settings-load-state" role="status"><span className="spinner" /> Loading integrations…</div>
            : <div className="system-integration-grid">
              {displayedIntegrations.map((integration) => {
                const result = integrationResults[integration.id] || integration.lastTest;
                const status = integrationResults[integration.id]?.status || integration.status;
                const displayStatus = integration.id === 'email'
                  ? getEmailDeliveryStatus({ configured: integration.configured, status })
                  : status;
                const statusLabel = integration.id === 'email'
                  ? getNotificationStatusLabel(displayStatus, notificationStatusLabels)
                  : status === 'working' ? 'Working'
                    : status === 'failed' ? 'Failed'
                      : status === 'not_configured' ? 'Not configured' : 'Configured';
                const statusIcon = integration.id === 'email'
                  ? displayStatus === 'configured' ? <CircleCheck size={15} aria-hidden="true" />
                    : displayStatus === 'needs_attention' ? <AlertTriangle size={15} aria-hidden="true" />
                      : <Info size={15} aria-hidden="true" />
                  : status === 'working' ? <CircleCheck size={15} aria-hidden="true" />
                    : status === 'failed' ? <X size={15} aria-hidden="true" />
                      : status === 'configured' ? <Circle size={15} aria-hidden="true" />
                        : <Info size={15} aria-hidden="true" />;
                const guide = INTEGRATION_SETUP_GUIDES[integration.id];
                const envSnippet = (integration.requiredVariables || [])
                  .map((name) => `${name}=`)
                  .join('\n');
                return (
                  <article
                    className="panel system-settings-card system-integration-card"
                    id={integration.id === 'email' ? 'integration-email' : undefined}
                    key={integration.id}
                  >
                    <div className="system-integration-card-heading">
                      <div><h4>{integration.name}</h4><p>{integration.purpose}</p></div>
                      <span className={`system-integration-status is-${displayStatus}`}>
                        {statusIcon}{statusLabel}
                      </span>
                    </div>
                    <div className="system-integration-managed">Managed by <strong>Server environment</strong></div>
                    {Object.entries(integration.publicValues || {}).filter(([, value]) => value !== null && value !== '').map(([key, value]) => (
                      <div className="system-integration-value" key={key}>
                        <span>{key === 'redirectUri' ? 'Platform Redirect URI' : key === 'authRedirectUri' ? 'Authentication Redirect URI' : key === 'bucketName' ? 'Bucket' : key === 'from' ? 'Sender' : key === 'provider' ? 'Provider' : key}</span>
                        <code>{String(value)}</code>
                        {(key === 'redirectUri' || key === 'authRedirectUri') && <button type="button" className="button secondary system-copy-button" onClick={() => void copyIntegrationText(String(value), key === 'authRedirectUri' ? 'Authentication Redirect URI' : 'Platform Redirect URI')}><Copy size={14} />Copy</button>}
                      </div>
                    ))}
                    <div className="system-integration-test-state">
                      <strong>Last test</strong>
                      {!result ? <span>Not tested</span> : (
                        <span>
                          {result.testedAt ? new Date(result.testedAt).toLocaleString() : 'Time unavailable'}
                          {Number.isFinite(Number(result.durationMs)) ? ` · ${Number(result.durationMs)} ms` : ''}
                        </span>
                      )}
                    </div>
                    {result?.message && <p className={status === 'failed' ? 'system-inline-error' : 'settings-readonly-note'} role={status === 'failed' ? 'alert' : 'status'}>{result.message}</p>}
                    {(integration.variables || []).length > 0 && (
                      <div className="system-integration-checklist">
                        <strong>Required environment variables</strong>
                        <ul>
                          {integration.variables.map(({ name, present, optional }) => (
                            <li key={name} className={present ? 'is-present' : 'is-missing'}>
                              <span aria-hidden="true">{present ? '✓' : '!'}</span>
                              <code>{name}</code>
                              <span>{present ? 'Present' : optional ? 'Optional' : 'Missing'}</span>
                            </li>
                          ))}
                        </ul>
                        {integration.invalidVariables?.length > 0 && <p className="system-inline-error">Invalid values for: {integration.invalidVariables.join(', ')}</p>}
                      </div>
                    )}
                    {!integration.configured && <p className="system-integration-affects"><strong>Setup needed:</strong> Set the missing or invalid variable names above in the local backend `.env` file or the deployment environment settings, then restart the backend. Secret values are never shown here.</p>}
                    <p className="system-integration-affects"><strong>Affects:</strong> {integration.affects}</p>
                    {guide && (
                      <details className="system-integration-guide">
                        <summary>How to configure</summary>
                        <p>Set the listed variable names in the backend `.env` file for local development or in your hosting provider’s environment settings, then restart the backend.</p>
                        {(integration.id === 'google' || integration.id === 'microsoft') && integration.publicValues?.redirectUri && <p>Register the exact callback URI(s) shown above in the provider’s application settings.</p>}
                        <a href={guide.url} target="_blank" rel="noreferrer">{guide.label}</a>
                        <pre><code>{envSnippet}</code></pre>
                        <button type="button" className="button secondary system-copy-button" onClick={() => void copyIntegrationText(envSnippet, '.env snippet')}><Copy size={14} />Copy .env snippet</button>
                      </details>
                    )}
                    <div className="system-integration-actions">
                      <button
                        type="button"
                        className="button secondary"
                        title={!integration.configured ? 'Set the required variables first' : ''}
                        disabled={!integration.configured || integrationsLoading || securitySaving}
                        onClick={() => beginReauthAction({ type: 'integration-test', integration: integration.id })}
                      >Test connection</button>
                      {integration.id === 'email' && <button
                        type="button"
                        className="button secondary"
                        title={!integration.configured ? 'Set the required variables first' : ''}
                        disabled={!integration.configured || integrationsLoading || securitySaving}
                        onClick={() => beginReauthAction({ type: 'integration-email-test', integration: 'email' })}
                      >Send test email</button>}
                    </div>
                  </article>
                );
              })}
              {!displayedIntegrations.length && <div className="system-settings-load-state">No integrations match this status.</div>}
            </div>}
          <section className="system-platform-services">
            <div className="system-platform-services-heading"><div><h3>Platform services</h3><p>Read-only runtime services managed by the deployment.</p></div></div>
            <div className="system-integration-grid">
              <article className="panel system-settings-card system-integration-card">
                <div className="system-integration-card-heading"><div><h4>Database connection</h4><p>PostgreSQL database availability and response time.</p></div>
                  <span className={`system-integration-status is-${databaseConnection?.status === 'connected' ? 'working' : databaseConnectionError ? 'failed' : 'configured'}`}>
                    {databaseConnection?.status === 'connected' ? <CircleCheck size={15} aria-hidden="true" /> : <Info size={15} aria-hidden="true" />}
                    {databaseConnection?.status === 'connected' ? 'Connected' : databaseConnectionError ? 'Unavailable' : 'Checking'}
                  </span>
                </div>
                <div className="system-status-row"><span>Mode</span><strong>{databaseConnection?.mode || 'Not reported'}</strong></div>
                <div className="system-status-row"><span>Latency</span><strong>{Number.isFinite(databaseConnection?.latencyMs) ? `${databaseConnection.latencyMs} ms` : '—'}</strong></div>
                <p className="settings-readonly-note">Database credentials are not displayed.</p>
                {databaseConnectionError && <p className="system-inline-error" role="alert">{databaseConnectionError}</p>}
                <button type="button" className="button secondary" disabled={databaseConnectionLoading} onClick={() => setReloadToken((value) => value + 1)}>{databaseConnectionLoading ? 'Checking…' : 'Check now'}</button>
              </article>
              <article className="panel system-settings-card system-integration-card">
                <div className="system-integration-card-heading"><div><h4>Backup operations</h4><p>Backup and restore capabilities exposed by this deployment.</p></div>
                  <span className={`system-integration-status ${backupStatus?.available ? 'is-configured' : 'is-not_configured'}`}><Info size={15} aria-hidden="true" />{backupStatus?.available ? 'Configured' : 'Not configured'}</span>
                </div>
                <div className="system-status-row"><span>Backup API</span><strong>{backupStatus?.available ? 'Available' : 'Not configured'}</strong></div>
                <p className="settings-readonly-note">{backupStatus?.statusLine || 'This deployment exposes no configured real backup mechanism. No unsupported actions are offered.'}</p>
              </article>
            </div>
          </section>
          {['integration-test', 'integration-email-test'].includes(reauthAction?.type) && (
            <div className="system-reauth-backdrop" role="presentation">
              <form className="panel system-reauth-dialog" role="dialog" aria-modal="true" aria-labelledby="system-reauth-title" onSubmit={submitReauthenticatedAction}>
                <h3 id="system-reauth-title">{reauthAction.type === 'integration-email-test' ? 'Confirm test email' : 'Confirm integration test'}</h3>
                <p className="settings-readonly-note">{reauthAction.type === 'integration-email-test' ? 'One clearly marked test message will be sent only to your signed-in administrator email address.' : 'Enter your current password to run this test. Provider credentials remain server-side.'}</p>
                <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" value={reauthPassword} onChange={(event) => setReauthPassword(event.target.value)} required maxLength={256} /></label>
                {reauthError && <p className="system-inline-error" role="alert">{reauthError}</p>}
                <div className="system-settings-actions">
                  <button type="button" className="button secondary" disabled={securitySaving} onClick={cancelReauthAction}>Cancel</button>
                  <button type="submit" className="button" disabled={securitySaving || !reauthPassword}>{securitySaving ? 'Testing…' : reauthAction.type === 'integration-email-test' ? 'Send test email' : 'Run test'}</button>
                </div>
              </form>
            </div>
          )}
        </div>
      ) : activeTab === 'information' ? (
        <div className="system-information-grid">
          <article className="panel system-settings-card">
            <h3>System information</h3>
            <dl className="system-information-list">
              <div><dt>Platform</dt><dd>{settings?.platform_name || 'EventHub'}</dd></div>
              <div><dt>Application version</dt><dd>{systemInfo?.applicationVersion || systemVersion?.version || 'Not reported'}</dd></div>
              <div><dt>Application environment</dt><dd>{systemVersion?.environment || 'Not reported'}</dd></div>
              <div><dt>Deployment revision</dt><dd>{systemVersion?.commit || 'Not reported'}</dd></div>
              <div><dt>Runtime</dt><dd>{systemInfo?.nodeVersion || 'Not reported'}</dd></div>
              <div><dt>Server time zone</dt><dd>{systemInfo?.timeZone || 'Not reported'}</dd></div>
              <div><dt>Database</dt><dd>{systemInfo?.database?.status === 'connected' ? `PostgreSQL — connected${Number.isFinite(systemInfo.database.latencyMs) ? ` (${systemInfo.database.latencyMs} ms)` : ''}` : systemInfoError ? 'Status unavailable' : 'Not reported'}</dd></div>
              <div><dt>API status</dt><dd>{systemInfo?.api?.status || 'Not reported'}</dd></div>
              <div><dt>Configured integrations</dt><dd>{Number.isFinite(systemInfo?.activeIntegrations) ? systemInfo.activeIntegrations : 'Not reported'}</dd></div>
              <div><dt>Platform status</dt><dd>{settings?.platform_status || 'Not reported'}</dd></div>
              <div><dt>Maintenance mode</dt><dd>{settings ? settings.maintenance_mode ? 'Enabled' : 'Disabled' : 'Checking…'}</dd></div>
              <div><dt>Settings last updated</dt><dd>{lastUpdated || 'Not recorded'}</dd></div>
              <div><dt>Last backup</dt><dd>{systemInfo?.lastBackupAt ? new Date(systemInfo.lastBackupAt).toLocaleString() : 'Not reported'}</dd></div>
              <div><dt>Health last checked</dt><dd>{healthCheckedAt || 'Not checked'}</dd></div>
            </dl>
            {systemHealthError && <p className="system-inline-error" role="alert">{systemHealthError}</p>}
            {systemInfoError && <p className="system-inline-error" role="alert">{systemInfoError}</p>}
            {systemVersionError && <p className="system-inline-error" role="alert">{systemVersionError}</p>}
          </article>
          <article className="panel system-settings-card">
            <h3>System health</h3>
            <div className="system-health-summary">
              <span className={`system-health-indicator ${systemHealth?.status === 'ok' && systemInfo?.api?.status === 'operational' && systemInfo?.database?.status === 'connected' ? 'is-ok' : systemHealthError || systemInfoError || systemHealth && systemHealth.status !== 'ok' ? 'is-error' : ''}`} aria-hidden="true" />
              <div><strong>{systemHealth?.status === 'ok' && systemInfo?.api?.status === 'operational' && systemInfo?.database?.status === 'connected' ? 'Health check passed' : systemHealthError || systemInfoError || systemHealth && systemHealth.status !== 'ok' ? 'Health check reported an issue' : 'Checking system health'}</strong><p>{systemHealthError || systemInfoError || (systemHealth && systemHealth.status !== 'ok' ? 'The application health endpoint reported an unhealthy state.' : 'Status is read from the application and database readiness endpoint.')}</p></div>
            </div>
            <button type="button" className="button secondary" onClick={runSystemHealthCheck} disabled={healthRefreshing}><RefreshCw size={14} aria-hidden="true" /> {healthRefreshing ? 'Checking…' : 'Run health check'}</button>
          </article>
          <article className="panel system-settings-card">
            <h3>Operational limitations</h3>
            <ul className="system-capability-list">
              <li>System configuration and maintenance controls use the existing administrator settings API.</li>
              <li>Role changes and audit history are provided by the existing secured dashboard services.</li>
              <li>Backup execution and restore are not exposed by this deployment.</li>
            </ul>
          </article>
        </div>
      ) : settings ? (
      <form className="system-settings-form" id="system-management-settings-form" ref={settingsFormRef} onSubmit={saveSettings}>
        <section className="system-settings-grid" aria-label={SYSTEM_MANAGEMENT_TABS.find(({ id }) => id === activeTab)?.label}>
            {activeTab === 'general' && <>
            {selectedGeneralSection === 'platform' && <article className="panel system-settings-card general-settings-accordion" id="general-section-platform" role="tabpanel" aria-labelledby="general-section-tab-platform">
              <div className="general-settings-section-header">
                <Building2 size={16} aria-hidden="true" />
                <span><h3 id="general-section-heading-platform" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.platform = element; }}>Platform Information</h3><small>Names, branding, locale, currency, and reporting timezone</small></span>
                <span className={`general-status-badge is-${setupStatuses.platform}`}>{getGeneralSettingsStatusLabel(setupStatuses.platform)}</span>
              </div>
              <div id="general-section-platform-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                {textField('platform_name', 'platformName', { maxLength: 100 })}
                {textField('platform_description', 'platformDescription', { multiline: true, maxLength: 500 })}
                <label className="field">
                  <span>{t('brandingLogoUrl')}</span>
                  <input name="branding_logo_url" data-setting-key="branding_logo_url" type="url" pattern="https://.*" maxLength={500} placeholder="https://example.com/logo.png" value={settings.branding_logo_url || ''} disabled={saving} onChange={(event) => changeSetting('branding_logo_url', event.target.value)} />
                  <div className="system-logo-upload">
                    <label className="button secondary">
                      <Upload size={15} aria-hidden="true" />
                      {logoUploading ? 'Uploading…' : 'Upload logo'}
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving || logoUploading || setupStatuses.storage !== 'configured'} onChange={uploadBrandLogo} />
                    </label>
                    <small>{setupStatuses.storage === 'configured' ? 'JPG, PNG, or WebP; 2 MB maximum.' : 'Logo uploads are unavailable while R2 is not configured. You can use an HTTPS URL above instead.'}</small>
                  </div>
                  {settings.branding_logo_url && /^https:\/\/\S+$/i.test(settings.branding_logo_url) && (
                    <div className="system-branding-preview">
                      {logoPreviewError
                        ? <span role="status">Logo preview unavailable.</span>
                        : <img src={settings.branding_logo_url} alt="Platform logo preview" onError={() => setLogoPreviewError(true)} />}
                    </div>
                  )}
                </label>
                <label className="field">
                  <span>{t('platformLocale')}</span>
                  <select name="platform_locale" data-setting-key="platform_locale" value={settings.platform_locale} disabled={saving} onChange={(event) => changeSetting('platform_locale', event.target.value)}>
                    <option value="en">English</option><option value="am">አማርኛ</option>
                  </select>
                </label>
                <label className="field">
                  <span>{t('platformCurrency')}</span>
                  <input name="platform_currency" data-setting-key="platform_currency" required pattern="[A-Z]{3}" maxLength={3} value={settings.platform_currency || 'ETB'} disabled={saving} onChange={(event) => changeSetting('platform_currency', event.target.value.toUpperCase())} />
                </label>
                <label className="field">
                  <span>{t('reportTimezone')}</span>
                  <input name="report_timezone" data-setting-key="report_timezone" required maxLength={64} value={settings.report_timezone || 'Africa/Addis_Ababa'} disabled={saving} onChange={(event) => changeSetting('report_timezone', event.target.value)} />
                </label>
              </div>
              </div>
            </article>}
            {selectedGeneralSection === 'office' && <article className="panel system-settings-card general-settings-accordion" id="general-section-office" role="tabpanel" aria-labelledby="general-section-tab-office">
              <div className="general-settings-section-header">
                <MapPin size={16} aria-hidden="true" />
                <span><h3 id="general-section-heading-office" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.office = element; }}>Office Location</h3><small>Verified address and map coordinates</small></span>
                <span className={`general-status-badge is-${setupStatuses.office}`}>{getGeneralSettingsStatusLabel(setupStatuses.office)}</span>
              </div>
              <div id="general-section-office-content" className="general-settings-section-content">
              {savedOfficeLocationConfigured
                ? <div className="office-location-state is-configured" role="status"><strong>Saved:</strong> {savedSettings?.support_address || 'Address not recorded'} ({savedSettings?.office_latitude}, {savedSettings?.office_longitude}) <a href={getGoogleMapsLinks(savedSettings).view} target="_blank" rel="noreferrer">View on map</a><p>{t('officeLocationStatusConfiguredHelp')}</p></div>
                : <div className={`office-location-state ${savedOfficeLocationInvalid ? 'is-invalid' : 'is-unconfigured'}`} role={savedOfficeLocationInvalid ? 'alert' : 'status'}><strong>{savedOfficeLocationInvalid ? 'Office coordinates need correction.' : 'Office location not configured.'}</strong><p>{t(savedOfficeLocationInvalid ? 'officeLocationStatusInvalidHelp' : 'officeLocationStatusMissingHelp')}</p></div>}
              <div className="system-settings-fields office-location-fields">
                {textField('office_name', 'officeName', { maxLength: 160 })}
                {textField('support_address', 'officeAddress', { maxLength: 255 })}
                <label className="field">
                  <span>{t('officeDirectionsUrl')}</span>
                  <input
                    type="url"
                    pattern="https://.*"
                    maxLength="500"
                    name="office_directions_url"
                    data-setting-key="office_directions_url"
                    value={settings.office_directions_url || ''}
                    disabled={saving}
                    onChange={(event) => changeSetting('office_directions_url', event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{t('latitude')}</span>
                  <input
                    type="number"
                    min="-90"
                    max="90"
                    step="any"
                    name="office_latitude"
                    data-setting-key="office_latitude"
                    value={settings.office_latitude ?? ''}
                    disabled={saving}
                    onChange={(event) => changeSetting('office_latitude', event.target.value)}
                    aria-invalid={Boolean(officeCoordinateErrors.office_latitude)}
                    aria-describedby={officeCoordinateErrors.office_latitude ? 'office-latitude-error' : undefined}
                  />
                  {officeCoordinateErrors.office_latitude && <small id="office-latitude-error" className="field-error">{officeCoordinateErrors.office_latitude}</small>}
                </label>
                <label className="field">
                  <span>{t('longitude')}</span>
                  <input
                    type="number"
                    min="-180"
                    max="180"
                    step="any"
                    name="office_longitude"
                    data-setting-key="office_longitude"
                    value={settings.office_longitude ?? ''}
                    disabled={saving}
                    onChange={(event) => changeSetting('office_longitude', event.target.value)}
                    aria-invalid={Boolean(officeCoordinateErrors.office_longitude)}
                    aria-describedby={officeCoordinateErrors.office_longitude ? 'office-longitude-error' : undefined}
                  />
                  {officeCoordinateErrors.office_longitude && <small id="office-longitude-error" className="field-error">{officeCoordinateErrors.office_longitude}</small>}
                </label>
              </div>
              <div className="office-location-map-wrap">
                <AdminOfficeLocationMap
                  latitude={settings.office_latitude}
                  longitude={settings.office_longitude}
                  disabled={saving}
                  onCoordinatesChange={(latitude, longitude) => {
                    setSettings((current) => ({
                      ...current,
                      office_latitude: String(latitude),
                      office_longitude: String(longitude),
                    }));
                    setOfficeCoordinateErrors({});
                    setNotice('');
                  }}
                />
              </div>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  if (!navigator.geolocation) {
                    setError('Geolocation is not available in this browser.');
                    return;
                  }
                  navigator.geolocation.getCurrentPosition(
                    (position) => {
                      setSettings((current) => ({
                        ...current,
                        office_latitude: String(position.coords.latitude.toFixed(6)),
                        office_longitude: String(position.coords.longitude.toFixed(6)),
                      }));
                      setNotice('Current location added. Verify the address before saving.');
                    },
                    () => setError('Location permission was denied or unavailable. Enter the coordinates manually.'),
                    { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 },
                  );
                }}
              >
                <MapPin size={15} aria-hidden="true" /> Use my current location
              </button>
              {String(settings.office_latitude ?? '').trim() && String(settings.office_longitude ?? '').trim() && (
                <p className="settings-readonly-note">
                  Directions preview: <a href={getGoogleMapsLinks(settings).directions} target="_blank" rel="noreferrer">Open directions</a>
                </p>
              )}
              <div className="system-settings-actions office-location-actions">
                <button className="button" type="button" disabled={saving || !officeLocationDirty} onClick={saveOfficeLocationSettings}>{saving ? t('savingOfficeLocation') : t('saveOfficeLocation')}</button>
                <button className="button secondary" type="button" disabled={saving} onClick={clearOfficeLocation}>{t('resetOfficeLocation')}</button>
              </div>
              </div>
            </article>}
            {selectedGeneralSection === 'contact' && <article className="panel system-settings-card general-settings-accordion" id="general-section-contact" role="tabpanel" aria-labelledby="general-section-tab-contact">
              <div className="general-settings-section-header">
                <Phone size={16} aria-hidden="true" /><span><h3 id="general-section-heading-contact" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.contact = element; }}>Contact Information</h3><small>Email, phone, support hours, and social links</small></span>
                <span className={`general-status-badge is-${setupStatuses.contact}`}>{getGeneralSettingsStatusLabel(setupStatuses.contact)}</span>
              </div>
              <div id="general-section-contact-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                {textField('support_email', 'supportEmail', { type: 'email', maxLength: 254 })}
                <label className="field">
                  <span>{t('supportPhone')}</span>
                  <input name="support_phone" data-setting-key="support_phone" type="tel" maxLength={40} value={settings.support_phone || ''} disabled={saving} onChange={(event) => changeSetting('support_phone', event.target.value)} onBlur={(event) => changeSetting('support_phone', normalizeEthiopianPhone(event.target.value))} />
                  {settings.support_phone && <small className="settings-field-helper">Normalized: {normalizeEthiopianPhone(settings.support_phone)}</small>}
                </label>
                {textField('support_hours', 'supportHours', { maxLength: 255 })}
                <div className="social-links-editor field">
                  <span>Social links</span>
                  {(parseSocialLinks(settings.social_links)).map((link, index) => (
                    <div className="social-link-row" key={`${link.platform || 'link'}-${index}`}>
                      <select aria-label="Social platform" value={link.label || link.platform || 'website'} onChange={(event) => {
                        const rows = parseSocialLinks(settings.social_links);
                        rows[index] = { ...rows[index], label: event.target.value };
                        updateSocialLinks(rows);
                      }}>
                        {['facebook','instagram','x','linkedin','youtube','telegram','tiktok','website'].map((platform) => <option key={platform} value={platform}>{platform}</option>)}
                      </select>
                      <input aria-label="Social link URL" type="url" placeholder="https://" value={link.url || ''} onChange={(event) => {
                        const rows = parseSocialLinks(settings.social_links);
                        rows[index] = { ...rows[index], url: event.target.value };
                        updateSocialLinks(rows);
                      }} />
                      <button type="button" className="button secondary" aria-label="Remove social link" onClick={() => updateSocialLinks(parseSocialLinks(settings.social_links).filter((_, rowIndex) => rowIndex !== index))}><X size={14} /></button>
                    </div>
                  ))}
                  <button type="button" className="button secondary" onClick={() => updateSocialLinks([...parseSocialLinks(settings.social_links), { label: 'website', url: '' }])}>Add link</button>
                  <small className="settings-field-helper">Links are stored as the existing JSON structure and must use HTTPS.</small>
                </div>
                <details className="social-links-advanced">
                  <summary>Advanced: edit as JSON</summary>
                  {textField('social_links', 'socialLinks', { multiline: true, maxLength: 5000 })}
                </details>
              </div>
              </div>
            </article>}
            {selectedGeneralSection === 'booking' && <article className="panel system-settings-card general-settings-accordion" id="general-section-booking" role="tabpanel" aria-labelledby="general-section-tab-booking">
              <div className="general-settings-section-header">
                <CalendarDays size={16} aria-hidden="true" /><span><h3 id="general-section-heading-booking" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.booking = element; }}>Booking Settings</h3><small>Confirmation, cancellation, and rescheduling rules</small></span>
                <span className={`general-status-badge is-${setupStatuses.booking}`}>{getGeneralSettingsStatusLabel(setupStatuses.booking)}</span>
              </div>
              <div id="general-section-booking-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                <label className="field">
                  <span>{t('bookingConfirmationWorkflow')}</span>
                  <select name="booking_confirmation_workflow" data-setting-key="booking_confirmation_workflow" value={settings.booking_confirmation_workflow} disabled={saving} onChange={(event) => changeSetting('booking_confirmation_workflow', event.target.value)}>
                    <option value="vendor_acceptance">{t('vendorAcceptance')}</option>
                    <option value="administrator_approval">{t('administratorApproval')}</option>
                  </select>
                </label>
                <label className="field">
                  <span>{t('cancellationCutoffHours')}</span>
                  <input name="booking_cancellation_cutoff_hours" data-setting-key="booking_cancellation_cutoff_hours" type="number" min="0" max="8760" step="1" value={settings.booking_cancellation_cutoff_hours} disabled={saving} onChange={(event) => changeSetting('booking_cancellation_cutoff_hours', Number(event.target.value))} />
                  <small className="settings-field-helper">Customers can cancel up to {Number(settings.booking_cancellation_cutoff_hours || 0)} hours before the booking.</small>
                </label>
                <label className="settings-toggle">
                  <span><strong>{t('bookingReschedulingEnabled')}</strong><small>{t('bookingRulesHelp')}</small></span>
                  <input name="booking_rescheduling_enabled" data-setting-key="booking_rescheduling_enabled" type="checkbox" checked={settings.booking_rescheduling_enabled} disabled={saving} onChange={(event) => changeSetting('booking_rescheduling_enabled', event.target.checked)} />
                </label>
                <label className="field">
                  <span>{t('rescheduleCutoffHours')}</span>
                  <input name="booking_reschedule_cutoff_hours" data-setting-key="booking_reschedule_cutoff_hours" type="number" min="0" max="8760" step="1" value={settings.booking_reschedule_cutoff_hours} disabled={saving || !settings.booking_rescheduling_enabled} onChange={(event) => changeSetting('booking_reschedule_cutoff_hours', Number(event.target.value))} />
                </label>
                <p className="settings-readonly-note">{t('bookingTimeLimitNote')}</p>
              </div>
              </div>
            </article>}
            {selectedGeneralSection === 'vendors' && <article className="panel system-settings-card general-settings-accordion" id="general-section-vendors" role="tabpanel" aria-labelledby="general-section-tab-vendors">
              <div className="general-settings-section-header">
                <Store size={16} aria-hidden="true" /><span><h3 id="general-section-heading-vendors" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.vendors = element; }}>Provider Settings</h3><small>Application requirements and verification policy</small></span>
                <span className={`general-status-badge is-${setupStatuses.vendors}`}>{getGeneralSettingsStatusLabel(setupStatuses.vendors)}</span>
              </div>
              <div id="general-section-vendors-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                <label className="settings-toggle">
                  <span><strong>{t('requireProviderCategory')}</strong><small>{t('vendorInformationHelp')}</small></span>
                  <input name="vendor_require_category" data-setting-key="vendor_require_category" type="checkbox" checked={settings.vendor_require_category} disabled={saving} onChange={(event) => changeSetting('vendor_require_category', event.target.checked)} />
                </label>
                <label className="settings-toggle">
                  <span><strong>{t('requireProviderCity')}</strong></span>
                  <input name="vendor_require_city" data-setting-key="vendor_require_city" type="checkbox" checked={settings.vendor_require_city} disabled={saving} onChange={(event) => changeSetting('vendor_require_city', event.target.checked)} />
                </label>
                <label className="settings-toggle">
                  <span><strong>{t('requireProviderDescription')}</strong></span>
                  <input name="vendor_require_description" data-setting-key="vendor_require_description" type="checkbox" checked={settings.vendor_require_description} disabled={saving} onChange={(event) => changeSetting('vendor_require_description', event.target.checked)} />
                </label>
                <label className="field">
                  <span>{t('vendorVerificationStatus')}</span>
                  <select name="vendor_verification_status" data-setting-key="vendor_verification_status" value={settings.vendor_verification_status || 'always'} disabled={saving} onChange={(event) => changeSetting('vendor_verification_status', event.target.value)}>
                    <option value="always">Always Required</option>
                    <option value="payouts_only">Required for Payouts Only</option>
                    <option value="optional">Optional</option>
                  </select>
                  <small className="settings-field-helper">
                    {settings.vendor_verification_status === 'payouts_only'
                      ? 'Required for payouts only.'
                      : settings.vendor_verification_status === 'optional'
                        ? 'Verification is optional.'
                        : 'Verification is always required.'}
                  </small>
                </label>
                <p className="settings-readonly-note">{t('servicePublicationRuleNote')}</p>
              </div>
              </div>
            </article>}
            </>}
            {activeTab === 'notifications' && <>
            <article className="panel system-settings-card">
              <h3>{t('notificationSettings')}</h3>
              <div className="system-settings-fields">
                {[
                  ['notify_admin_user_registrations', 'notifyUserRegistrations'],
                  ['notify_admin_vendor_applications', 'notifyProviderApplications'],
                  ['notify_admin_complaints', 'notifyComplaints'],
                ].map(([settingKey, labelKey]) => (
                  <label className="settings-toggle" key={settingKey}>
                    <span>
                      <strong>{t(labelKey)}</strong>
                      {!emailNotificationsEnabled && (
                        <small id={`email-notifications-disabled-${settingKey}`}>
                          {emailNotificationDisabledReason}
                        </small>
                      )}
                    </span>
                    <input
                      type="checkbox"
                      checked={settings[settingKey]}
                      disabled={saving || !emailNotificationsEnabled}
                      aria-describedby={!emailNotificationsEnabled ? `email-notifications-disabled-${settingKey}` : undefined}
                      onChange={(event) => changeSetting(settingKey, event.target.checked)}
                    />
                  </label>
                ))}
                <NotificationChannelStatus
                  channels={notificationChannelStatuses}
                  loading={notificationChannelStatusLoading}
                  error={notificationChannelStatusError}
                  announcement={notificationChannelStatusAnnouncement ? t('notificationStatusUpdated') : ''}
                  labels={{
                    title: t('notificationChannelStatus'),
                    refresh: t('notificationStatusRefresh'),
                    refreshing: t('notificationStatusRefreshing'),
                    checking: t('notificationStatusChecking'),
                    ...notificationStatusLabels,
                    channels: {
                      inApp: t('notificationChannel_inApp'),
                      email: t('notificationChannel_email'),
                      sms: t('notificationChannel_sms'),
                    },
                  }}
                  emailSecretsNote={t('emailSecretsNote')}
                  goToIntegrationsLabel={t('goToIntegrations')}
                  onRefresh={() => void refreshNotificationChannelStatuses({ announce: true })}
                  onGoToIntegrations={openEmailIntegration}
                />
              </div>
            </article>
            </>}
            {activeTab === 'general' && selectedGeneralSection === 'payments' && (
            <article className="panel system-settings-card general-settings-accordion" id="general-section-payments" role="tabpanel" aria-labelledby="general-section-tab-payments">
              <div className="general-settings-section-header">
                <Wallet size={16} aria-hidden="true" /><span><h3 id="general-section-heading-payments" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.payments = element; }}>Payment Settings</h3><small>Refund window, provider status, and currencies</small></span>
                <span className={`general-status-badge is-${setupStatuses.payments}`}>{getGeneralSettingsStatusLabel(setupStatuses.payments)}</span>
              </div>
              <div id="general-section-payments-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                <label className="field">
                  <span>{t('refundRequestWindowDays')}</span>
                  <input name="refund_request_window_days" data-setting-key="refund_request_window_days" type="number" min="0" max="365" step="1" value={settings.refund_request_window_days} disabled={saving} onChange={(event) => changeSetting('refund_request_window_days', Number(event.target.value))} />
                  <small className="settings-field-helper">0 means no limit.</small>
                </label>
                <div className="settings-status-row">
                  <span>{t('paymentProviderStatus')}</span>
                  <strong>{configuration?.payments?.configured ? `${t('configured')} (${configuration.payments.provider})` : t('pendingIntegration')}</strong>
                </div>
                <button type="button" className="button secondary" onClick={() => selectTab('integrations')}>Go to Integrations</button>
                <label className="field">
                  <span>{t('supportedCurrencies')}</span>
                  <input
                    name="currencies_in_use"
                    data-setting-key="currencies_in_use"
                    value={(() => {
                      try {
                        const currencies = JSON.parse(settings.currencies_in_use || '["ETB"]');
                        return Array.isArray(currencies) ? currencies.join(', ') : settings.platform_currency || 'ETB';
                      } catch {
                        return settings.platform_currency || 'ETB';
                      }
                    })()}
                    disabled={saving}
                    onChange={(event) => {
                      const currencies = [...new Set(event.target.value.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean))];
                      if (!currencies.includes(settings.platform_currency)) {
                        setError(`Currencies in use must include the platform currency ${settings.platform_currency}.`);
                        return;
                      }
                      changeSetting('currencies_in_use', JSON.stringify(currencies));
                    }}
                    placeholder="ETB, USD"
                  />
                </label>
                <p className="settings-readonly-note">{t('paymentSecretsNote')}</p>
              </div>
              </div>
            </article>
            )}
            {activeTab === 'general' && selectedGeneralSection === 'registration' && (
            <article className="panel system-settings-card general-settings-accordion" id="general-section-registration" role="tabpanel" aria-labelledby="general-section-tab-registration">
              <div className="general-settings-section-header">
                <ShieldCheck size={16} aria-hidden="true" /><span><h3 id="general-section-heading-registration" tabIndex={-1} ref={(element) => { generalSectionHeadingRefs.current.registration = element; }}>Registration Settings</h3><small>Public sign-up and email verification status</small></span>
                <span className={`general-status-badge is-${setupStatuses.registration}`}>{getGeneralSettingsStatusLabel(setupStatuses.registration)}</span>
              </div>
              <div id="general-section-registration-content" className="general-settings-section-content">
              <div className="system-settings-fields">
                <label className="settings-toggle">
                  <span><strong>{t('publicRegistration')}</strong><small>{t('publicRegistrationHelp')}</small></span>
                  <input name="public_registration_enabled" data-setting-key="public_registration_enabled" type="checkbox" checked={settings.public_registration_enabled} disabled={saving} onChange={(event) => changePublicRegistration(event.target.checked)} />
                </label>
                <label className="field">
                  <span>{t('defaultRegistrationRole')}</span>
                  <select name="default_registration_role" data-setting-key="default_registration_role" value={settings.default_registration_role} disabled={saving} onChange={(event) => changeSetting('default_registration_role', event.target.value)}>
                    <option value="customer">{t('customer')}</option>
                  </select>
                  <small className="settings-field-helper">Public registration creates Customer accounts only and opens the Customer dashboard.</small>
                </label>
                <div className="settings-status-row"><span>Email verification</span><strong>{emailVerificationStatusLabel}</strong></div>
                {emailVerificationError && <p className="settings-readonly-note" role="status">{emailVerificationError}</p>}
                <p className="settings-readonly-note">
                  {emailVerificationStatus === 'configured'
                    ? 'Email verification is configured in the server environment.'
                    : emailVerificationStatus === 'needs_attention'
                      ? t('emailVerificationNeedsAttention')
                      : emailVerificationStatus === 'not_configured'
                        ? 'Email verification is not configured. New accounts are active without email verification until an email provider is configured.'
                        : 'Email verification status has not yet been checked.'}
                </p>
                <button type="button" className="button secondary" onClick={() => selectTab('integrations')}>Go to Integrations</button>
              </div>
              </div>
            </article>
            )}
            {activeTab === 'maintenance' && <>
            <article className="panel system-settings-card">
              <h3>{t('maintenanceSettings')}</h3>
              <div className="system-settings-fields">
                <label className="field">
                  <span>{t('platformStatus')}</span>
                  <select value={settings.platform_status} disabled={saving} onChange={(event) => changePlatformStatus(event.target.value)}>
                    <option value="open">{t('platformOpen')}</option>
                    <option value="locked">{t('platformLocked')}</option>
                    <option value="maintenance">{t('maintenance')}</option>
                  </select>
                </label>
                <label className="settings-toggle">
                  <span><strong>{t('maintenanceMode')}</strong><small>{t('maintenanceModeHelp')}</small></span>
                  <input type="checkbox" checked={settings.maintenance_mode} disabled={saving} onChange={(event) => changeMaintenanceMode(event.target.checked)} />
                </label>
                {textField('maintenance_message', 'maintenanceMessage', { multiline: true, maxLength: 1000 })}
              </div>
            </article>
            <article className="panel system-settings-card">
              <h3>Backup operations</h3>
              {!canManageBackups ? (
                <p className="settings-readonly-note" role="status">Backups are unavailable to this account until the Backup and Restore Management permission is granted. Apply migration 076 on the TEST branch, then reload the page.</p>
              ) : backupLoading && !backupStatus ? (
                <p className="settings-readonly-note" role="status">Checking backup availability…</p>
              ) : backupStatus?.available ? (
                <>
                  <p className="settings-readonly-note" role="status">{backupStatus.statusLine}</p>
                  <div className="system-status-row"><span>Last successful backup</span><strong>{backupStatus.lastSuccessfulBackup?.started_at ? new Date(backupStatus.lastSuccessfulBackup.started_at).toLocaleString() : 'None yet'}</strong></div>
                  <div className="system-status-row"><span>Retention</span><strong>Keep the last {backupStatus.retentionCount} backups</strong></div>
                  <div aria-live="polite" className="settings-readonly-note">
                    Job status: {backupStatus.runningJob?.status ? backupStatus.runningJob.status.replace(/^\w/, (letter) => letter.toUpperCase()) : 'No backup running'}
                  </div>
                </>
              ) : (
                <>
                  <p className="settings-readonly-note" role="status">{backupStatus?.statusLine || 'Backups are not available: configuration has not been verified.'}</p>
                  {backupStatus?.missing?.length > 0 && <p className="settings-readonly-note">Missing requirement: {backupStatus.missing.join(', ')}</p>}
                  <a className="as-button as-button-quiet" href="/admin/system-settings?tab=integrations">Go to Integrations</a>
                </>
              )}
              {canManageBackups && backupError && <p className="system-inline-error" role="alert">{backupError}</p>}
              {canManageBackups && backupStatus?.available && (
                <form onSubmit={submitBackupCreate} className="system-settings-actions">
                  <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" maxLength={256} value={backupPassword} onChange={(event) => setBackupPassword(event.target.value)} required /></label>
                  <button className="button" type="submit" disabled={backupAction === 'creating' || Boolean(backupStatus.runningJob)}>
                    {backupStatus.runningJob ? `Backup ${backupStatus.runningJob.status}` : backupAction === 'creating' ? 'Starting backup…' : 'Create backup now'}
                  </button>
                </form>
              )}
              {backupJobs.length > 0 && (
                <table className="backup-jobs-table">
                  <thead><tr><th>Created</th><th>Method</th><th>Size</th><th>Status</th><th>Checksum</th></tr></thead>
                  <tbody>{backupJobs.map((job) => <tr key={job.id}><td data-label="Created">{new Date(job.started_at).toLocaleString()}</td><td data-label="Method">{job.method}</td><td data-label="Size">{Number.isFinite(job.size_bytes) && job.size_bytes > 0 ? `${Math.round(job.size_bytes / 1024)} KB` : '—'}</td><td data-label="Status">{job.status}</td><td data-label="Checksum">{job.checksum_sha256 ? job.checksum_sha256.slice(0, 12) : '—'}</td></tr>)}</tbody>
                </table>
              )}
              <div className="settings-readonly-note">
                <strong>How to restore</strong>
                <p>Restore is always manual. Enable maintenance mode, take a fresh backup, restore into a NEW empty target or a newly created Neon branch, verify row counts, then manually switch the application connection string. Data created after the backup may be lost. There is no restore-to-production control.</p>
              </div>
            </article>
            </>}
        </section>
      </form>
      ) : (
        <div className="system-settings-load-state" role={error && canManageSettings ? 'alert' : 'status'}>
          {loading ? <><span className="spinner" />{t('loading')}</> : <><p>{error || 'System settings are unavailable.'}</p>{canManageSettings && <button className="button secondary" type="button" onClick={refreshSystemManagement}>Retry</button>}</>}
        </div>
      )}
      </div>
      </div>
    </section>
  );
}

function MaintenancePage({ platformName, message, onAdminSignIn }) {
  const language = useLanguage();
  return (
    <main className="maintenance-screen">
      <section className="panel maintenance-card">
        <AuthBrand />
        <p className="eyebrow">{platformName}</p>
        <h1>{translate('maintenancePageTitle', language)}</h1>
        <p>{message}</p>
        <button className="button" type="button" onClick={onAdminSignIn}>{translate('administratorSignIn', language)}</button>
      </section>
    </main>
  );
}

function SettingsPage({ user, currentPath }) {
  return <ApiSettingsPage user={user} currentPath={currentPath} />;
}

export default function App(){
  const language = useLanguage();
  const authSessionState = useAuthSessionSnapshot();
  const [user,setUser]=useState(null);const [checking,setChecking]=useState(true);const [slug,setSlug]=useState('overview');const [sidebarOpen,setSidebarOpen]=useState(false);const [sidebarCollapsed,setSidebarCollapsed]=useState(false);const [globalError,setGlobalError]=useState('');const [showLogin,setShowLogin]=useState(false);const [portal,setPortal]=useState('admin');const [currentPath,setCurrentPath]=useState(() => `${window.location.pathname || '/'}${window.location.search || ''}`);const [platformAvailability,setPlatformAvailability]=useState(null);
  const menuGroups = useMemo(() => staticAdminMenuGroups
    .map((group) => ({ ...group, items: filterAdminMenuItems(group.items, user) }))
    .filter((group) => group.items.length > 0), [user]);

  const normalizePath = useCallback((path) => {
    if (!path || path === '') return '/';
    const [pathname, search = ''] = String(path).split('?');
    const next = pathname.replace(/\/+$/, '');
    return `${next || '/'}${search ? `?${search}` : ''}`;
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = 'ltr';
  }, [language]);

  useEffect(() => {
    if (DEMO_AUTH_ENABLED) {
      setPlatformAvailability({
        platformName: 'EventHub',
        maintenanceMode: false,
        publicRegistrationEnabled: true,
        emailVerificationConfigured: false,
        defaultRegistrationRole: 'customer',
      });
      return undefined;
    }

    const controller = new AbortController();
    const updateAvailability = (settings) => {
      if (settings.platform_locale) setPlatformDefaultLanguage(settings.platform_locale);
      setPlatformAvailability((current) => ({
        ...current,
        platformName: settings.platform_name ?? current?.platformName ?? 'EventHub',
        platformDescription: settings.platform_description ?? current?.platformDescription ?? '',
        brandingLogoUrl: settings.branding_logo_url ?? current?.brandingLogoUrl ?? '',
        platformLocale: settings.platform_locale ?? current?.platformLocale ?? 'en',
        maintenanceMode: Boolean(settings.maintenance_mode) || settings.platform_status === 'maintenance' || settings.platform_status === 'locked' || current?.maintenanceMode === true && settings.maintenance_mode === undefined && settings.platform_status === undefined,
        maintenanceMessage: settings.maintenance_message ?? current?.maintenanceMessage ?? '',
        publicRegistrationEnabled: settings.public_registration_enabled ?? current?.publicRegistrationEnabled ?? true,
        defaultRegistrationRole: settings.default_registration_role ?? current?.defaultRegistrationRole ?? 'customer',
        supportEmail: settings.support_email ?? current?.supportEmail ?? '',
        supportPhone: settings.support_phone ?? current?.supportPhone ?? '',
      }));
    };

    api('/platform/availability', { signal: controller.signal }).then((response) => {
      if (!response.data || typeof response.data !== 'object') throw new Error('Platform availability could not be loaded.');
      setPlatformAvailability(response.data);
      if (response.data.platformLocale) setPlatformDefaultLanguage(response.data.platformLocale);
    }).catch((issue) => {
      if (issue.name !== 'AbortError') setGlobalError(issue.message || 'Platform availability could not be loaded.');
    });

    const settingsListener = (event) => updateAvailability(event.detail || {});
    window.addEventListener('eventflow-settings-updated', settingsListener);
    return () => {
      controller.abort();
      window.removeEventListener('eventflow-settings-updated', settingsListener);
    };
  }, []);

  useEffect(() => {
    if (!platformAvailability) return;
    document.documentElement.dataset.platformName = platformAvailability.platformName || 'EventHub';
    document.documentElement.dataset.platformDescription = platformAvailability.platformDescription || '';
    document.documentElement.dataset.brandingLogoUrl = platformAvailability.brandingLogoUrl || '';
    document.documentElement.dataset.supportEmail = platformAvailability.supportEmail || '';
    document.documentElement.dataset.supportPhone = platformAvailability.supportPhone || '';
    if (platformAvailability.platformName) document.title = `${platformAvailability.platformName} | Plan · Book · Celebrate`;
  }, [platformAvailability]);

  const navigatePublic = useCallback((path) => {
    const next = normalizePath(path);
    window.history.pushState({}, '', next);
    setCurrentPath(next);
  }, [normalizePath]);

  const resolve = useCallback(() => {
    const nextPath = normalizePath(`${window.location.pathname}${window.location.search}`);
    setCurrentPath(nextPath);
    const nextSlug = adminSlugFromPath(nextPath);
    if (nextSlug !== null) setSlug(nextSlug);
  }, [normalizePath]);

  useEffect(() => {
    const params = new URLSearchParams(currentPath.split('?')[1] || '');
    if (params.get('oauth') === 'success') {
      setPlatformSessionHint();
      void authSessionLoader.load({
        force: true,
        mode: getAuthSessionMode(window.location.pathname),
      });
    }
  }, [currentPath]);

  useEffect(()=>{
    resolve();
    const listener=()=>resolve();
    window.addEventListener('popstate',listener);
    if (DEMO_AUTH_ENABLED && !hasPlatformSessionHint() && !window.location.pathname.startsWith('/admin')) {
      try {
        const demoProfile = toDemoUser(readDemoSession());
        if (demoProfile) {
          setUser(demoProfile);
          setPortal(demoProfile.role);
          authSessionLoader.setAuthenticated(demoProfile, demoProfile.role);
        } else {
          authSessionLoader.setUnauthenticated();
        }
      } catch (issue) {
        setGlobalError(issue.message);
        authSessionLoader.setUnauthenticated();
      } finally {
        setChecking(false);
      }
    } else if (!shouldProbeAuthSession(window.location.pathname, hasPlatformSessionHint())
      && new URLSearchParams(window.location.search).get('oauth') !== 'success') {
      if (authSessionLoader.getSnapshot().status === 'loading') {
        authSessionLoader.setUnauthenticated();
      }
      setChecking(false);
    } else {
      void authSessionLoader.load({
        mode: getAuthSessionMode(window.location.pathname),
      });
    }
    return()=>window.removeEventListener('popstate',listener);
  },[resolve]);

  useEffect(() => {
    const routePath = currentPath.split('?')[0];
    if (!shouldProbeAuthSession(routePath, hasPlatformSessionHint())) return;
    if (authSessionLoader.getSnapshot().status === 'authenticated') return;
    if (isSessionRequiredPath(routePath)) setChecking(true);
    void authSessionLoader.load({
      force: true,
      mode: getAuthSessionMode(routePath),
    });
  }, [currentPath]);

  useEffect(() => {
    if ((DEMO_AUTH_ENABLED && !hasPlatformSessionHint() && !currentPath.split('?')[0].startsWith('/admin'))
      || authSessionState.status === 'loading') return;
    setChecking(false);
    if (authSessionState.status === 'authenticated') {
      setUser(authSessionState.user);
      setPortal(authSessionState.role);
      setGlobalError('');
    } else if (authSessionState.status === 'unauthenticated') {
      setUser(null);
      setPortal('admin');
    } else {
      setUser(null);
      setPortal('admin');
    }
  }, [authSessionState, currentPath]);

  useEffect(() => {
    const params = new URLSearchParams(currentPath.split('?')[1] || '');
    if (params.get('oauth') === 'success' && authSessionState.status === 'authenticated') {
      navigatePublic(dashboardPathForRole(authSessionState.role));
    }
  }, [authSessionState, currentPath, navigatePublic]);

  useEffect(() => {
    if (currentPath.split('?')[0] !== '/auth/callback') return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams(currentPath.split('?')[1] || '');
    const token = params.get('token') || '';
    const failureReason = params.get('reason') || '';
    let cancelled = false;

    const fail = (reason) => {
      if (cancelled) return;
      navigatePublic(`/login?oauth=error&reason=${encodeURIComponent(reason || 'oauth_callback_failed')}`);
    };

    if (failureReason) {
      fail(failureReason);
      return undefined;
    }
    if (!token) {
      fail('invalid_state');
      return undefined;
    }

    (async () => {
      try {
        try {
          globalThis.sessionStorage?.setItem('eventhub_auth_token', token);
        } catch {
          // The backend cookie session still signs the user in.
        }
        let sessionUser;
        try {
          const response = await api('/auth/session', {
            signal: controller.signal,
            headers: { Authorization: `Bearer ${token}` },
          });
          sessionUser = response?.user;
        } catch (issue) {
          if (issue?.name === 'AbortError') return;
          const response = await api('/platform/me', { signal: controller.signal });
          sessionUser = response?.user;
        }
        const role = String(sessionUser?.role || '').toLowerCase();
        if (!sessionUser || !['admin', 'provider', 'customer'].includes(role)) {
          throw new Error('The account session could not be verified.');
        }
        if (cancelled) return;
        setPlatformSessionHint();
        authSessionLoader.setAuthenticated(sessionUser, role);
        setUser(sessionUser);
        setPortal(role);
        setGlobalError('');
        setShowLogin(false);
        setChecking(false);
        navigatePublic(dashboardPathForRole(role));
      } catch (issue) {
        if (issue?.name === 'AbortError' || cancelled) return;
        fail(issue?.code || 'oauth_callback_failed');
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [currentPath, navigatePublic]);

  useEffect(() => {
    function handleAuthInvalidated() {
      const loginPath = getAdministratorSessionExpiredRedirect(window.location.pathname);
      if (loginPath) {
        window.history.replaceState({}, '', loginPath);
        setCurrentPath(loginPath);
      }
      authSessionLoader.setUnauthenticated();
      setUser(null);
      setPortal('admin');
    }
    window.addEventListener('eventhub:auth-invalidated', handleAuthInvalidated);
    return () => window.removeEventListener('eventhub:auth-invalidated', handleAuthInvalidated);
  }, []);

  useEffect(() => {
    if (!user || DEMO_AUTH_ENABLED) return;
    const preferredLanguage = user.preferred_language;
    if (preferredLanguage === 'en' || preferredLanguage === 'am') setLanguage(preferredLanguage);
  }, [portal, user?.id, user?.preferred_language, user?.role, user?.roles]);

  async function loginPublic(email,password,rememberMe=false){
    let platformUser;
    try {
      platformUser = await authenticatePlatformUser(api, email, password, rememberMe);
    } catch (issue) {
      if (issue?.code === 'ADMIN_LOGIN_REQUIRED') {
        navigatePublic('/admin/login');
        return;
      }
      throw issue;
    }
    const role = platformUser.role;
    authSessionLoader.setAuthenticated(platformUser, role);
    setUser(platformUser);setPortal(role);setGlobalError('');setShowLogin(false);
    const continuation = sessionStorage.getItem('eventhub_after_login');
    sessionStorage.removeItem('eventhub_after_login');
    navigatePublic(postLoginRedirectForRole(role, continuation));
    return { user: platformUser, role, continuation, redirected: true };
  }
  async function loginAdministrator(email, password, rememberMe=false) {
    const administrator = await authenticateAdministrator(api, email, password, rememberMe);
    authSessionLoader.setAuthenticated(administrator, 'admin');
    setUser(administrator);
    setPortal('admin');
    setGlobalError('');
    setShowLogin(false);
    navigatePublic('/admin/dashboard');
  }
  async function linkAdministratorOAuth(email, password) {
    await api('/platform/oauth/admin-link', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    const response = await api('/auth/me');
    const administrator = response?.user;
    if (!administrator || administrator.isAdministrator !== true) {
      throw new Error('The administrator session could not be verified.');
    }
    authSessionLoader.setAuthenticated(administrator, 'admin');
    setUser(administrator);
    setPortal('admin');
    setGlobalError('');
    setShowLogin(false);
    navigatePublic('/admin/dashboard');
  }
  async function linkPublicOAuth(email, password) {
    const response = await api('/platform/oauth/admin-link', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    const linkedUser = response?.user;
    const role = String(linkedUser?.role || '').toLowerCase();
    if (!linkedUser || !['admin', 'provider', 'customer'].includes(role)) {
      throw new Error('The account session could not be verified.');
    }
    authSessionLoader.setAuthenticated(linkedUser, role);
    setUser(linkedUser);
    setPortal(role);
    setGlobalError('');
    setShowLogin(false);
    navigatePublic(dashboardPathForRole(role));
  }
  async function registerPublic(form){
    const {
      fullName,
      email,
      phone,
      password,
      confirmPassword,
      acceptedTerms,
    } = form;
    if (DEMO_AUTH_ENABLED) {
      const validationErrors = validateRegistrationForm(form);
      if (Object.values(validationErrors).some(Boolean)) throw new Error('Please correct the registration fields and try again.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid email address.');
      if (!phone || !/^(?:09\d{8}|\+2519\d{8})$/.test(phone.trim().replace(/[\s().-]/g, ''))) throw new Error('Enter a valid Ethiopian phone number.');
      if (!isValidDemoPassword(password) || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) throw new Error('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
      throw new Error('Registration requires the server to record the account for administrator review.');
    }
    let response;
    try {
      response = await api('/platform/register', { method: 'POST', body: JSON.stringify({
        fullName,
        email,
        phone,
        password,
        accountType: 'customer',
        acceptedTerms,
      }) });
    } catch (issue) {
      if (issue?.status === 404) {
        response = await api('/auth/register', { method: 'POST', body: JSON.stringify({
          fullName,
          email,
          phone,
          password,
          accountType: 'customer',
          acceptedTerms,
        }) });
      } else {
        throw issue;
      }
    }
    if (!response?.data?.registrationPending
      || response.data.status !== 'pending'
      || response.data.registrationReviewStatus !== 'pending'
      || response.data.role !== 'customer') {
      throw new Error('The server did not confirm that the account is pending administrator approval.');
    }
    return response;
  }
  async function setPassword(token, password) {
    return api('/platform/set-password', { method: 'POST', body: JSON.stringify({ token, password }) });
  }
  async function requestPasswordResetOtp(email){ if(DEMO_AUTH_ENABLED)throw Object.assign(new Error('Browser-only demo mode cannot send reset emails.'),{status:503,code:'DEMO_AUTH'}); return api('/platform/account/password/forgot',{method:'POST',body:JSON.stringify({email})}); }
  async function verifyPasswordResetOtp(email,code){ if(DEMO_AUTH_ENABLED)throw Object.assign(new Error('Browser-only demo mode cannot send reset emails.'),{status:503,code:'DEMO_AUTH'}); return api('/platform/account/password/verify-otp',{method:'POST',body:JSON.stringify({email,code})}); }
  async function resetPassword(email,resetSessionToken,newPassword,confirmPassword){ if(DEMO_AUTH_ENABLED)throw Object.assign(new Error('Browser-only demo mode cannot send reset emails.'),{status:503,code:'DEMO_AUTH'}); return api('/platform/account/password/reset',{method:'POST',body:JSON.stringify({email,resetSessionToken,newPassword,confirmPassword})}); }
  async function verifyEmail(token){ const response = await api('/platform/verify-email',{method:'POST',body:JSON.stringify({token})}); return response; }
  function navigate(next) {
    if (next === 'logout') {
      void logout();
      return;
    }
    const [nextSlug, hash = ''] = String(next).split('#', 2);
    const navigationEvent = new CustomEvent('eventhub-before-app-navigation', {
      detail: { destination: nextSlug },
      cancelable: true,
    });
    if (!window.dispatchEvent(navigationEvent)) return;
    const destination = DEMO_AUTH_ENABLED && nextSlug === 'account-settings' ? 'settings' : nextSlug;
    const path = adminPathForSlug(destination);
    if (!path) {
      setGlobalError(translate('nav.admin.unavailable', language));
      return;
    }
    history.pushState({}, '', `${path}${hash ? `#${hash}` : ''}`);
    setSlug(adminSlugFromPath(path) || 'overview');
    setSidebarOpen(false);
    setGlobalError('');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }
  function toggleAdminSidebar(){if(window.matchMedia('(max-width: 760px)').matches)setSidebarOpen((current)=>!current);else setSidebarCollapsed((current)=>!current);}
  async function logout(){
    const navigationEvent = new CustomEvent('eventhub-before-app-navigation', {
      detail: { destination: 'logout', hasUnsavedChanges: false },
      cancelable: true,
    });
    if (!window.dispatchEvent(navigationEvent)) return;
    const isAdministrator = user?.isAdministrator === true;
    if ((navigationEvent.detail.hasUnsavedChanges || !isAdministrator)
      && !window.confirm(translate('confirmLogout', language))) return;
    let logoutIssue = null;
    try {
      if (DEMO_AUTH_ENABLED) clearDemoSession();
      if (user) await api(isAdministrator ? '/auth/logout' : '/platform/logout',{method:'POST'});
    } catch (issue) {
      logoutIssue = issue;
      console.error('The backend logout request failed; clearing the local session:', issue);
    }
    clearPlatformSessionHint();
    authSessionLoader.setUnauthenticated();
    setUser(null);
    setShowLogin(false);
    setPortal('admin');
    setGlobalError(logoutIssue ? translate('logoutFailed', language) : '');
    try {
      window.sessionStorage.removeItem('eventhub_after_login');
      window.sessionStorage.removeItem('eventhub_auth_token');
    } catch (issue) {
      console.error('Post-login navigation state could not be cleared:', issue);
    }
    const loginPath = isAdministrator ? '/admin/login' : '/login';
    window.history.replaceState({}, '', loginPath);
    setCurrentPath(loginPath);
  }

  const publicRoutes = {
    '/': <PublicOverview user={user} currentPath={currentPath} onNavigate={navigatePublic} onLogout={logout} />,
    '/events': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><EventsPage onNavigate={navigatePublic} user={user} currentPath={currentPath} /></PublicPageLayout>,
    '/vendors': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ProvidersPage user={user} onNavigate={navigatePublic} currentPath={currentPath} /></PublicPageLayout>,
    '/services': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ServicesPage onNavigate={navigatePublic} user={user} currentPath={currentPath} /></PublicPageLayout>,
    '/service-categories': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ServiceCategoriesPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>,
    '/categories': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CategoriesPage onNavigate={navigatePublic} /></PublicPageLayout>,
    '/register': <RegisterPage
      onRegister={registerPublic}
      registrationEnabled={platformAvailability?.publicRegistrationEnabled ?? true}
      emailVerificationConfigured={platformAvailability?.emailVerificationConfigured}
    />,
    '/forgot-password': <ForgotPasswordPage onSubmit={requestPasswordResetOtp} onVerify={verifyPasswordResetOtp} onReset={resetPassword} />,
    '/set-password': <SetPasswordPage onSubmit={setPassword} />,
    '/help': <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><HelpPage /></PublicPageLayout>,
  };

  const routePath = currentPath.split('?')[0];
  const legacyRoleTab = legacyRoleManagementTabForPath(routePath);
  const legacyServiceCategory = routePath === '/admin/categories';
  const isAiChatRoute = routePath === '/ai-chat' || /^\/ai-chat\/\d+$/.test(routePath);
  const eventRoute = routePath.match(/^\/events\/(\d+)$/);
  const postRoute = routePath.match(/^\/posts\/(\d+)$/);
  const returnToCustomerUpdates = new URLSearchParams(currentPath.split('?')[1] || '').get('from') === 'customer-updates';
  const postDetailBackPath = returnToCustomerUpdates
    ? '/customer/dashboard?view=updates'
    : '/';
  const serviceRoute = routePath.match(/^\/services\/(\d+)$/);
  const vendorRoute = routePath.match(/^\/vendors\/(\d+)$/);
  const customerBookingRoute = routePath.match(/^\/customer\/bookings\/(\d+)$/);
  const roleDashboardRoute = /^\/(customer|provider)\/dashboard(?:\/|$)/.test(routePath)
    || routePath === '/provider/new-post';
  const requiresSession = isSessionRequiredPath(routePath);
  const oldProviderRedirects = {
    '/organizer/dashboard': '/provider/dashboard?workspace=events&view=overview',
    '/vendor/dashboard': '/provider/dashboard?workspace=services&view=overview',
    '/provider/events': '/provider/dashboard?workspace=events&view=overview',
    '/provider/services': '/provider/dashboard?workspace=services&view=overview',
    '/provider/dashboard/events': '/provider/dashboard?workspace=events&view=overview',
    '/provider/dashboard/services': '/provider/dashboard?workspace=services&view=overview',
  };
  if (oldProviderRedirects[routePath]) {
    return <Navigate to={oldProviderRedirects[routePath]} replace />;
  }
  if (routePath === '/auth/callback') {
    return <SplashScreen label={translate('oauthConnecting', language)} />;
  }
  if (checking && requiresSession) return <SplashScreen label="Checking your session…" />;
  if (requiresSession && !user && ['error', 'rate-limited', 'waking'].includes(authSessionState.status)) {
    return <SessionRecoveryPage
      sessionState={authSessionState}
      sessionMode={getAuthSessionMode(routePath)}
    />;
  }
  if (routePath === '/admin/login') {
    if (user) {
      return user.isAdministrator === true
        ? <Navigate to="/admin/dashboard" replace />
        : <Navigate to="/login" replace />;
    }
    return <LoginPage onLogin={loginAdministrator} onOAuthLink={linkAdministratorOAuth} onNavigate={navigatePublic} administrator />;
  }
  if (routePath === '/verify-email') return <EmailVerificationPage onNavigate={navigatePublic} />;
  if (routePath === '/account/connections') {
    const target = user ? dashboardPathForRole(mainRoleForRole(user.role)) : '/login';
    return <Navigate to={target} replace />;
  }
  if (routePath.startsWith('/admin') && (!user || user.isAdministrator !== true)) {
    return <ProtectedRoute user={user} allowedRoles={['admin']} onNavigate={navigatePublic} />;
  }
  if (routePath.startsWith('/admin') && user) {
    const requestedAdminSlug = adminSlugFromPath(routePath);
    const requiredPermission = adminPermissionForSlug(requestedAdminSlug);
    if (!hasAdminPermission(user, requiredPermission)) {
      if (requestedAdminSlug === 'overview') {
        const landingSlug = firstAuthorizedAdminSlug(user, [...menu.map(([itemSlug]) => itemSlug), 'profile', 'account-settings']);
        if (landingSlug) return <Navigate to={adminPathForSlug(landingSlug)} replace />;
      }
      return <AccessDeniedPage onNavigate={navigatePublic} adminPermissionRequired />;
    }
    if (legacyRoleTab) {
      return <Navigate to={`/admin/roles?tab=${legacyRoleTab}`} replace />;
    }
    if (legacyServiceCategory) {
      return <Navigate to="/admin/services?tab=categories" replace />;
    }
  }
  if (roleDashboardRoute) {
    const requestedRole = routePath.split('/')[1];
    const requiredRole = requestedRole;
    if (!user || mainRoleForRole(user.role) !== requiredRole) {
      return <ProtectedRoute user={user} allowedRoles={[requiredRole]} onNavigate={navigatePublic} />;
    }
  }
  if (platformAvailability?.maintenanceMode && !(user && portal === 'admin') && routePath !== '/login' && !routePath.startsWith('/admin')) {
    return <MaintenancePage platformName={platformAvailability.platformName} message={platformAvailability.maintenanceMessage} onAdminSignIn={() => navigatePublic('/login')} />;
  }
  if (routePath === '/posts') {
    const params = new URLSearchParams(currentPath.split('?')[1] || '');
    const section = params.get('section') || 'latest';
    const sort = section === 'recommended' ? 'recommended' : section === 'featured' ? 'featured' : 'latest';
    const title = section === 'recommended' ? 'Recommended Posts' : section === 'featured' ? 'Featured Posts' : 'Latest Posts';
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><main className="page-shell"><PostsFeed api={api} onNavigate={navigatePublic} title={title} limit={30} sort={sort} showHeading showFilters={false} endpoint="/public/posts"/></main></PublicPageLayout>;
  }
  if (postRoute) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><PostDetailPage api={api} postId={postRoute[1]} onNavigate={navigatePublic} backPath={postDetailBackPath}/></PublicPageLayout>;
  const rsvpRoute = routePath.match(/^\/rsvp\/([a-f0-9]{64})$/i);
  if (rsvpRoute) return <GuestRsvpPage token={rsvpRoute[1]} api={api}/>;
  if (customerBookingRoute) {
    if (!user || user.role !== 'customer') return <ProtectedRoute user={user} allowedRoles={['customer']} onNavigate={navigatePublic} />;
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CustomerBookingDetailsPage bookingId={customerBookingRoute[1]} api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  }
  if (isAiChatRoute) {
    if (!user || user.isAdministrator === true) {
      return <ProtectedRoute user={user} allowedRoles={['customer', 'provider']} onNavigate={navigatePublic} />;
    }
    if (DEMO_AUTH_ENABLED) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><main className="page-shell"><div className="info-card wide" role="alert">{translate('aiChatDemoUnavailable', language)}</div></main></PublicPageLayout>;
    return <AIChat user={user} currentPath={currentPath} onNavigate={navigatePublic}/>;
  }
  if (routePath === '/search') {
    const params = new URLSearchParams(currentPath.split('?')[1] || '');
    const query = params.get('q') || '';
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><SearchResultsPage initialQuery={query} initialCategory={params.get('category') || ''} initialLocation={params.get('location') || ''} onNavigate={navigatePublic}/></PublicPageLayout>;
  }
  if (routePath === '/vendor-application') {
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><VendorApplicationPage user={user} onNavigate={navigatePublic}/></PublicPageLayout>;
  }
  if (eventRoute) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><EventDetailsPage eventId={eventRoute[1]} user={user} api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/events' || routePath === '/events/upcoming') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><EventsPage onNavigate={navigatePublic} user={user} currentPath={currentPath} /></PublicPageLayout>;
  if (routePath === '/vendors' || routePath.startsWith('/vendors?')) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ProvidersPage user={user} onNavigate={navigatePublic} currentPath={currentPath} /></PublicPageLayout>;
  if (vendorRoute) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ProviderDetailPage vendorId={vendorRoute[1]} user={user} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/services') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ServicesPage user={user} onNavigate={navigatePublic} currentPath={currentPath} /></PublicPageLayout>;
  if (serviceRoute) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ServiceDetailPage serviceId={serviceRoute[1]} user={user} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/service-categories') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ServiceCategoriesPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath.startsWith('/service-categories/')) {
    const slug = routePath.replace(/^\/service-categories\//, '');
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CategoryDetailPage slug={slug} onNavigate={navigatePublic} /></PublicPageLayout>;
  }
  if (routePath === '/categories' || routePath.startsWith('/categories?')) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CategoriesPage onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath.startsWith('/categories/')) {
    const slug = routePath.replace(/^\/categories\//, '');
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CategoryDetailPage slug={slug} onNavigate={navigatePublic} /></PublicPageLayout>;
  }
  if (routePath === '/about') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><AboutPage onNavigate={navigatePublic} currentPath={currentPath} /></PublicPageLayout>;
  if ([
    '/about/mission-vision',
    '/about/how-it-works',
    '/about/why-choose',
    '/about/team',
    '/about/partners',
    '/about/success-stories',
    '/about/faqs',
  ].includes(routePath)) return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><AboutPage onNavigate={navigatePublic} currentPath={currentPath} /></PublicPageLayout>;
        if (routePath === '/contact') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><ContactPage currentPath={currentPath} onNavigate={navigatePublic} canManageOfficeLocation={mainRoleForRole(user?.role) === 'admin' && hasAdminPermission(user, 'system.settings.manage')} /></PublicPageLayout>;
  if (routePath === '/privacy') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><PrivacyPage /></PublicPageLayout>;
  if (routePath === '/terms') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><TermsPage /></PublicPageLayout>;
  if (routePath === '/cookie-policy') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CookiePolicyPage /></PublicPageLayout>;
  if (routePath === '/refund-policy') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><RefundPolicyPage /></PublicPageLayout>;
  if (routePath === '/') return publicRoutes['/'];
  if (routePath === '/calendar') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><EventCalendarPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/venues') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><PopularVenuesPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/compare') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><CompareProvidersPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/recently-viewed') return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><RecentlyViewedPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  if (routePath === '/my-favorites' || routePath === '/recommendations') {
    if (routePath === '/my-favorites' && user?.role !== 'customer') return <ProtectedRoute user={user} allowedRoles={['customer']} onNavigate={navigatePublic} />;
    const page = routePath === '/my-favorites'
      ? <MyFavoritesPage api={api} onNavigate={navigatePublic} />
      : <RecommendationsPage api={api} onNavigate={navigatePublic} user={user} />;
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}>{page}</PublicPageLayout>;
  }
  if (routePath === '/my-bookings') {
    if (user?.role !== 'customer') return <ProtectedRoute user={user} allowedRoles={['customer']} onNavigate={navigatePublic} />;
    return <PublicPageLayout currentPath={currentPath} user={user} onNavigate={navigatePublic} onLogout={logout}><MyEventBookingsPage api={api} onNavigate={navigatePublic} /></PublicPageLayout>;
  }
  if(!user){
    if (routePath === '/login') return <><LoginPage onLogin={loginPublic} onOAuthLink={linkPublicOAuth} onNavigate={navigatePublic} showForgotPassword oauthNotice={oauthNoticeFromPath(currentPath, language)} /><AIChatWidget user={null} onNavigate={navigatePublic}/></>;
    if (routePath === '/register') return <><RegisterPage
      onRegister={registerPublic}
      registrationEnabled={platformAvailability?.publicRegistrationEnabled ?? true}
      emailVerificationConfigured={platformAvailability?.emailVerificationConfigured}
    /><AIChatWidget user={null} onNavigate={navigatePublic}/></>;
    if (routePath === '/forgot-password') return <ForgotPasswordPage onSubmit={requestPasswordResetOtp} onVerify={verifyPasswordResetOtp} onReset={resetPassword} />;
    if (routePath === '/set-password') return <><SetPasswordPage onSubmit={setPassword} /><AIChatWidget user={null} onNavigate={navigatePublic}/></>;
    if (currentPath === '/help') return <PublicPageLayout currentPath={currentPath} user={null} onNavigate={navigatePublic} onLogout={logout}><HelpPage /></PublicPageLayout>;
    if (['/events', '/events/upcoming'].includes(currentPath.split('?')[0])) return <PublicPageLayout currentPath={currentPath} user={null} onNavigate={navigatePublic} onLogout={logout}><EventsPage onNavigate={navigatePublic} user={null} currentPath={currentPath} /></PublicPageLayout>;
    if (publicRoutes[routePath]) return publicRoutes[routePath];
    return <NotFoundPage onNavigate={navigatePublic}/>;
  }

  if (mainRoleForRole(portal) === 'customer') return <><CustomerDashboard user={user} onLogout={logout} onUserChange={setUser} onNavigatePublic={navigatePublic}/></>;
  if (mainRoleForRole(portal) === 'provider') {
    return <><ProviderDashboard user={user} onLogout={logout} onUserChange={setUser} onNavigatePublic={navigatePublic}/></>;
  }
  return (
    <div className={`app-shell dashboard-admin-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <DashboardSidebar
        roleTitle={translate('adminDashboard', language).toUpperCase()}
        groups={menuGroups}
        activePage={['homepage-content', 'hero-images'].includes(slug) ? 'posts' : slug}
        onNavigate={navigate}
        collapsed={sidebarCollapsed}
        mobileOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        language={language}
        className="admin-dashboard-sidebar"
        adminUser={user}
        onLogout={logout}
        flat
      />
      <div className={`mobile-scrim ${sidebarOpen ? 'visible' : ''}`} onClick={() => setSidebarOpen(false)}/>
      <main className="main-area">
        <DashboardHeader
          user={user}
          onNavigate={(target) => navigate(target === 'settings' ? 'account-settings' : target)}
          onLogout={logout}
          onToggleSidebar={toggleAdminSidebar}
          onUserChange={setUser}
          isAdmin={!user.role || user.role === 'admin'}
          showGlobalSearch={['overview', 'account-settings'].includes(slug)}
          sidebarExpanded={window.matchMedia('(max-width: 760px)').matches ? sidebarOpen : !sidebarCollapsed}
        />
        <div className="content">
          {!['posts', 'homepage-content', 'hero-images'].includes(slug) && !['users', 'profile', 'account-settings', 'settings', 'audit-logs'].includes(slug) && <AdminSectionNavigation activeSlug={slug} onNavigate={navigate} user={user} language={language}/>}
          {globalError && <div className="alert error">{globalError}<button className="dismiss" onClick={() => setGlobalError('')}>{translate('dismiss', language)}</button></div>}
          {['posts', 'homepage-content', 'hero-images'].includes(slug) ? <AdminContentManagement key={slug}
            initialTab={slug === 'homepage-content' ? 'homepage' : slug === 'hero-images' ? 'banners' : 'all'}
            permissions={{
              create: hasAdminPermission(user, 'posts.create'),
              edit: hasAdminPermission(user, 'posts.edit'),
              delete: hasAdminPermission(user, 'posts.delete'),
              publish: hasAdminPermission(user, 'posts.publish') || hasAdminPermission(user, 'posts.approve'),
              feature: hasAdminPermission(user, 'posts.edit'),
            }}
          />
            : slug === 'account-settings' ? <AdminAccountSettings user={user} onUserChange={setUser}/>
            : slug === 'overview' ? <Overview onNavigate={navigate} authSessionState={authSessionState}/>
              : slug === 'services' ? <AdminServiceManagement user={user}/>
              : ['users', 'customers', 'providers'].includes(slug) ? <AdminUserManagement key={slug} currentAdminId={user.id} canCreateUser={hasAdminPermission(user, 'users.create')}/>
                  : ['all-providers', 'vendors'].includes(slug) ? <AdminProviderManagement/>
                    : slug === 'vendor-verification' ? <AdminProviderVerification/>
                      : ['verification-requests', 'approved-providers', 'rejected-providers'].includes(slug) ? <AdminProviderVerification key={slug} initialStatus={slug === 'verification-requests' ? 'pending' : slug === 'approved-providers' ? 'verified' : 'rejected'}/>
                        : ['events', 'event-operations', 'pending-events', 'approved-events', 'rejected-events'].includes(slug) ? <AdminEventManagement key={slug} initialStatus={slug === 'pending-events' ? 'pending_approval' : slug === 'approved-events' ? 'published' : slug === 'rejected-events' ? 'rejected' : ''} permissions={{
                          create: hasAdminPermission(user, 'events.create'),
                          edit: hasAdminPermission(user, 'events.edit'),
                          approve: hasAdminPermission(user, 'events.approve'),
                          delete: hasAdminPermission(user, 'events.delete'),
                          categoriesView: hasAdminPermission(user, 'categories.view'),
                          categoriesCreate: hasAdminPermission(user, 'categories.create'),
                          categoriesEdit: hasAdminPermission(user, 'categories.edit'),
                          categoriesDelete: hasAdminPermission(user, 'categories.delete'),
                        }}/>
                        : ['bookings', 'booking-status', 'booking-disputes'].includes(slug) ? <AdminBookingManagement key={slug} initialStatus={slug === 'booking-disputes' ? 'under_review' : ''} permissions={{
                            approve: hasAdminPermission(user, 'bookings.approve'),
                            export: hasAdminPermission(user, 'bookings.export'),
                            manage: hasAdminPermission(user, 'bookings.manage'),
                          }}/>
                            : slug === 'loyalty' ? <AdminLoyaltyManagement user={user}/>
                            : ['payments', 'transactions', 'refunds', 'financial-reports'].includes(slug) ? <AdminFinancialManagement
                                key={slug}
                                user={user}
                                initialTab={slug === 'transactions' ? 'transactions' : slug === 'refunds' ? 'refunds' : slug === 'financial-reports' ? 'reports' : 'overview'}
                                reportsContent={<Reports user={user} initialReport="payments"/>}
                              />
                                : slug === 'notifications' ? <AdminNotifications canManage={hasAdminPermission(user, 'notifications.manage')}/>
                                  : slug === 'messages' ? <AdminCommunication canManage={hasAdminPermission(user, 'contact.manage')}/>
                                    : slug === 'audit-logs' ? <SettingsPage user={user} currentPath={currentPath}/>
                                    : slug === 'profile' ? (DEMO_AUTH_ENABLED
                                      ? <DataPage slug="profile" user={user} onUserChange={setUser}/>
                                      : <AdminProfile user={user} onUserChange={setUser}/>)
                                      : ['roles', 'access-control'].includes(slug) ? <AdminRoleManagement user={user} activeView={slug}/>
                                        : ['reports', 'user-reports', 'event-reports', 'booking-reports', 'financial-reports', 'provider-performance'].includes(slug) ? <Reports
                                          key={slug}
                                          user={user}
                                          initialReport={slug === 'user-reports' ? 'users' : slug === 'event-reports' ? 'events' : slug === 'booking-reports' ? 'bookings' : slug === 'financial-reports' ? 'payments' : slug === 'provider-performance' ? 'vendor-performance' : 'overview'}
                                        />
                                        : slug === 'settings' ? <SettingsPage user={user} currentPath={currentPath}/>
                                          : <DataPage slug={slug} user={user} onUserChange={setUser}/>}
        </div>
        <footer className="footer">{translate('adminDashboard', language)} <span>•</span> {translate('securePlatform', language)}</footer>
      </main>
    </div>
  );
}
