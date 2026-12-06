'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { User, ShoppingCart, ChevronDown, Heart, Menu, Search, X, Sparkles } from 'lucide-react';
import { useSelector, useDispatch } from 'react-redux';
import { restoreCustomerSession, logoutCustomerUser } from '@/store/slices/authSlice';
import ProfileDropdown from './ProfileDropdown';
import MobileSidebarDrawer from './MobileSidebarDrawer';
import { getLocalInterests } from '@/lib/api/interests';

export default function MainHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const dispatch = useDispatch();
  const customerUser = useSelector((state) => state.auth?.customer?.user);
  const savedCount = useSelector((state) => state.wishlist?.totalCount || 0);
  const cartItems = useSelector((state) => state.cart?.items || []);
  const cartCount = cartItems.reduce((acc, i) => acc + (i.quantity || 1), 0);
  const cartTotal = cartItems.reduce((acc, i) => acc + (parseFloat(i.price || 0) * (i.quantity || 1)), 0);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const dropdownContainerRef = useRef(null);
  const closeTimeoutRef = useRef(null);

  // ── Search State ──────────────────────────────────────────────
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const searchInputRef = useRef(null);
  const searchPanelRef = useRef(null);
  const suggestionsTimerRef = useRef(null);

  // Focus input when search bar opens
  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 80);
    }
    if (!isSearchOpen) {
      setSearchQuery('');
      setSuggestions([]);
    }
  }, [isSearchOpen]);

  // Close search on route change
  useEffect(() => {
    setIsSearchOpen(false);
  }, [pathname]);

  // Click-outside to close search panel
  useEffect(() => {
    if (!isSearchOpen) return;
    const handleOutside = (e) => {
      if (searchPanelRef.current && !searchPanelRef.current.contains(e.target)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isSearchOpen]);

  // Escape key closes search
  useEffect(() => {
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsSearchOpen(false);
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, []);

  // Debounced live suggestions fetch
  useEffect(() => {
    if (suggestionsTimerRef.current) clearTimeout(suggestionsTimerRef.current);
    const q = searchQuery.trim();
    if (!q || q.length < 2) {
      setSuggestions([]);
      return;
    }
    suggestionsTimerRef.current = setTimeout(async () => {
      setSuggestionsLoading(true);
      try {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';
        const res = await fetch(`${apiUrl}/products?search=${encodeURIComponent(q)}&limit=6&page=1`);
        const json = await res.json();
        if (json.success && Array.isArray(json.data?.products)) {
          setSuggestions(json.data.products.slice(0, 6));
        } else {
          setSuggestions([]);
        }
      } catch {
        setSuggestions([]);
      } finally {
        setSuggestionsLoading(false);
      }
    }, 260);
  }, [searchQuery]);

  // Navigate to products page with search query
  const handleSearchSubmit = (overrideQuery) => {
    const q = (overrideQuery !== undefined ? overrideQuery : searchQuery).trim();
    if (!q) return;
    setIsSearchOpen(false);
    router.push(`/products?search=${encodeURIComponent(q)}`);
  };

  // Click a suggestion → go to product detail page
  const handleSuggestionClick = (prod) => {
    setIsSearchOpen(false);
    router.push(`/products/${prod.slug || prod.id}`);
  };

  // ── Account dropdown ──────────────────────────────────────────
  // Restore customer session on initial render
  useEffect(() => {
    dispatch(restoreCustomerSession());
  }, [dispatch]);

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownContainerRef.current && !dropdownContainerRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMouseEnter = () => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
    setIsDropdownOpen(true);
  };

  const handleMouseLeave = () => {
    closeTimeoutRef.current = setTimeout(() => {
      setIsDropdownOpen(false);
    }, 180);
  };

  const handleToggleClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDropdownOpen((prev) => !prev);
  };

  const handleLogout = () => {
    dispatch(logoutCustomerUser());
    setIsDropdownOpen(false);
  };

  // Exactly 4 navigation links as requested
  const navLinks = [
    { label: 'Home', href: '/' },
    { label: 'All Products', href: '/products' },
    { label: 'About Us', href: '/about' },
    { label: 'Contact Us', href: '/contact' },
  ];

  const QUICK_SEARCHES = ['Jewellery', 'Earrings', 'Rings', 'Teddy Bears', 'New Arrivals', 'Best Sellers'];

  return (
    <header
      style={{
        backgroundColor: '#FFFFFF',
        borderBottom: isSearchOpen ? '1px solid #EDE9FE' : '1px solid #E8E1F5',
        position: 'sticky',
        top: 0,
        zIndex: 45,
        boxShadow: isSearchOpen
          ? '0 8px 32px rgba(109, 40, 217, 0.12)'
          : '0 2px 10px rgba(109, 40, 217, 0.03)',
        transition: 'box-shadow 0.25s ease, border-color 0.25s ease',
      }}
      ref={searchPanelRef}
    >
      {/* ── Main Navbar Row ───────────────────────────────────────── */}
      <div
        className="header-main-container"
        style={{
          maxWidth: '1420px',
          margin: '0 auto',
          padding: '8px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
        }}
      >
        {/* Left Side: Mobile Menu Toggle & Brand Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flexShrink: 0 }}>
          {/* Hamburger Menu Button (Visible on screens <= 1100px) */}
          <button
            type="button"
            className="header-mobile-toggle-btn"
            onClick={() => setIsMobileDrawerOpen(true)}
            aria-label="Open navigation sidebar"
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: '#FAF5FF',
              border: '1px solid #E9D5FF',
              color: '#6D28D9',
              display: 'none',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
              transition: 'all 0.15s ease',
            }}
          >
            <Menu size={20} strokeWidth={2.2} />
          </button>

          {/* 1. Brand Logo (SVG Icon + Name Underneath) */}
          <Link
            href="/"
            className="header-brand-logo"
            aria-label="ThePurple Home"
            style={{
              textDecoration: 'none',
              display: 'inline-flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2px',
              flexShrink: 0,
              lineHeight: 1,
              padding: '2px 4px',
            }}
          >
            <img
              src="/images/thepurple-logo.svg"
              alt="ThePurple Logo"
              className="header-brand-logo-img"
              width={44}
              height={42}
              style={{
                height: '42px',
                width: 'auto',
                objectFit: 'contain',
                display: 'block',
                filter: 'drop-shadow(0 2px 6px rgba(109, 40, 217, 0.14))',
              }}
            />
            <span
              className="header-brand-name"
              style={{
                fontFamily: "var(--font-serif, 'Playfair Display', Georgia, serif)",
                fontSize: '0.88rem',
                fontWeight: 800,
                letterSpacing: '-0.02em',
                lineHeight: 1,
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <span style={{ color: '#18181B' }}>the</span>
              <span style={{ color: '#6D28D9' }}>purple</span>
            </span>
          </Link>
        </div>

        {/* 2. Center Navigation Links (Evenly Spaced & Space-Filling) */}
        <nav
          className="header-center-nav"
          style={{
            flex: '1',
            maxWidth: '680px',
            margin: '0 auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-evenly',
            padding: '0 16px',
          }}
        >
          {navLinks.map((item, idx) => {
            const isActive = item.href === '/' ? pathname === '/' : pathname?.startsWith(item.href);

            return (
              <Link
                key={idx}
                href={item.href}
                prefetch={true}
                style={{
                  fontSize: '14.5px',
                  fontWeight: isActive ? 700 : 600,
                  color: isActive ? '#6D28D9' : '#27272A',
                  textDecoration: 'none',
                  padding: '8px 16px',
                  borderRadius: '10px',
                  position: 'relative',
                  backgroundColor: isActive ? '#FAF5FF' : 'transparent',
                  transition: 'all 0.15s ease',
                  letterSpacing: '-0.01em',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  whiteSpace: 'nowrap',
                }}
                onMouseEnter={(e) => {
                  if (!isActive) {
                    e.currentTarget.style.color = '#6D28D9';
                    e.currentTarget.style.backgroundColor = '#FAF5FF';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isActive) {
                    e.currentTarget.style.color = '#27272A';
                    e.currentTarget.style.backgroundColor = 'transparent';
                  }
                }}
              >
                <span>{item.label}</span>
                {isActive && (
                  <span
                    style={{
                      position: 'absolute',
                      bottom: '2px',
                      left: '20%',
                      right: '20%',
                      height: '2px',
                      backgroundColor: '#6D28D9',
                      borderRadius: '2px',
                    }}
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {/* 3. Right Action Items (Search, Wishlist, Account & Cart) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexShrink: 0 }}>

          {/* ── Search Toggle Icon Button ── */}
          <button
            type="button"
            onClick={() => setIsSearchOpen((prev) => !prev)}
            aria-label={isSearchOpen ? 'Close search' : 'Open search'}
            title="Search products"
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '50%',
              backgroundColor: isSearchOpen ? '#7E22CE' : '#F5F3FF',
              border: isSearchOpen ? '1.5px solid #7E22CE' : '1.5px solid #E9D5FF',
              color: isSearchOpen ? '#FFFFFF' : '#6D28D9',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
              transition: 'all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)',
              boxShadow: isSearchOpen ? '0 4px 14px rgba(126, 34, 206, 0.35)' : 'none',
              transform: isSearchOpen ? 'scale(1.08)' : 'scale(1)',
            }}
            onMouseEnter={(e) => {
              if (!isSearchOpen) {
                e.currentTarget.style.backgroundColor = '#EDE9FE';
                e.currentTarget.style.transform = 'scale(1.08)';
              }
            }}
            onMouseLeave={(e) => {
              if (!isSearchOpen) {
                e.currentTarget.style.backgroundColor = '#F5F3FF';
                e.currentTarget.style.transform = 'scale(1)';
              }
            }}
          >
            {isSearchOpen
              ? <X size={17} strokeWidth={2.5} />
              : <Search size={17} strokeWidth={2.2} />
            }
          </button>

          {/* Wishlist Link */}
          <Link
            href="/wishlist"
            className="header-wishlist-link"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              textDecoration: 'none',
              color: '#374151',
              padding: '6px 10px',
              borderRadius: '8px',
              transition: 'all 0.15s ease',
              position: 'relative',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = '#FAF5FF';
              e.currentTarget.style.color = '#7E22CE';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = 'transparent';
              e.currentTarget.style.color = '#374151';
            }}
          >
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Heart size={19} color="#6D28D9" fill={savedCount > 0 ? '#6D28D9' : 'none'} />
              {savedCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '-6px',
                    right: '-8px',
                    backgroundColor: '#7E22CE',
                    color: '#FFFFFF',
                    fontSize: '10px',
                    fontWeight: 800,
                    borderRadius: '10px',
                    padding: '1px 5px',
                    minWidth: '16px',
                    textAlign: 'center',
                    lineHeight: '14px',
                    boxShadow: '0 1px 4px rgba(126, 34, 206, 0.4)',
                  }}
                >
                  {savedCount}
                </span>
              )}
            </div>
            <span style={{ fontSize: '13px', fontWeight: 600 }}>Wishlist</span>
          </Link>

          {/* Account Container with Hover + Click Dropdown */}
          <div
            ref={dropdownContainerRef}
            style={{ position: 'relative' }}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={handleToggleClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  handleToggleClick(e);
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                color: '#18181B',
                cursor: 'pointer',
                userSelect: 'none',
                padding: '4px 6px',
                borderRadius: '8px',
                backgroundColor: isDropdownOpen ? '#FAF5FF' : 'transparent',
                transition: 'background-color 0.15s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FAF5FF')}
              onMouseLeave={(e) => {
                if (!isDropdownOpen) e.currentTarget.style.backgroundColor = 'transparent';
              }}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  backgroundColor: isDropdownOpen ? '#7C3AED' : '#F5F3FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: isDropdownOpen ? '#FFFFFF' : '#4C1D95',
                  flexShrink: 0,
                  transition: 'all 0.2s ease',
                  boxShadow: isDropdownOpen ? '0 3px 10px rgba(124, 58, 237, 0.3)' : 'none',
                }}
              >
                <User size={18} strokeWidth={2} />
              </div>
              <div className="header-action-text" style={{ lineHeight: 1.25 }}>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 700,
                    color: isDropdownOpen ? '#6D28D9' : '#18181B',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    transition: 'color 0.15s ease',
                  }}
                >
                  <span>Account</span>
                  <ChevronDown
                    size={13}
                    style={{
                      transform: isDropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.2s ease',
                      color: isDropdownOpen ? '#6D28D9' : '#8B8795',
                    }}
                  />
                </div>
                <div style={{ fontSize: '11px', color: '#5F5A6B', fontWeight: 500 }}>
                  {customerUser ? `Hi, ${customerUser.name?.split(' ')[0] || 'Member'}` : 'Sign In / Register'}
                </div>
              </div>
            </div>

            {/* Profile Dropdown Component */}
            {isDropdownOpen && (
              <ProfileDropdown
                user={customerUser}
                onLogout={handleLogout}
                onClose={() => setIsDropdownOpen(false)}
              />
            )}
          </div>

          {/* Cart Action Button */}
          <Link
            href="/cart"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              textDecoration: 'none',
              color: '#18181B',
              padding: '6px 8px',
              borderRadius: '8px',
              transition: 'background-color 0.15s ease',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FAF5FF')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            <div style={{ position: 'relative' }}>
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  backgroundColor: '#F5F3FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#4C1D95',
                  transition: 'background-color 0.15s, color 0.15s',
                }}
              >
                <ShoppingCart size={18} strokeWidth={2} />
              </div>
              {cartCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '-3px',
                    right: '-3px',
                    backgroundColor: '#6D28D9',
                    color: '#FFFFFF',
                    fontSize: '10px',
                    fontWeight: 800,
                    minWidth: '18px',
                    height: '18px',
                    borderRadius: '10px',
                    padding: '0 4px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '2px solid #FFFFFF',
                  }}
                >
                  {cartCount}
                </span>
              )}
            </div>
            <div className="header-action-text" style={{ lineHeight: 1.25 }}>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#18181B' }}>Cart</div>
              <div style={{ fontSize: '11px', color: '#6D28D9', fontWeight: 700 }}>
                ₹{cartTotal.toLocaleString('en-IN')}
              </div>
            </div>
          </Link>
        </div>
      </div>

      {/* ── Animated Search Panel (slides down below navbar) ─────── */}
      <div
        className="navbar-search-panel"
        style={{
          overflow: 'hidden',
          maxHeight: isSearchOpen ? '480px' : '0',
          transition: 'max-height 0.35s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.28s ease',
          opacity: isSearchOpen ? 1 : 0,
          backgroundColor: '#FFFFFF',
          borderTop: isSearchOpen ? '1px solid #EDE9FE' : '1px solid transparent',
        }}
      >
        <div
          style={{
            maxWidth: '1420px',
            margin: '0 auto',
            padding: '18px 24px 22px',
          }}
        >
          {/* Search Input Row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              backgroundColor: '#FAF5FF',
              border: '2px solid #C084FC',
              borderRadius: '16px',
              padding: '0 16px',
              boxShadow: '0 4px 20px rgba(192, 132, 252, 0.15)',
            }}
          >
            <Search size={20} color="#9333EA" strokeWidth={2.2} style={{ flexShrink: 0 }} />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearchSubmit();
              }}
              placeholder="Search products, categories, collections…"
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                backgroundColor: 'transparent',
                fontSize: '15px',
                fontWeight: 500,
                color: '#1E1B4B',
                padding: '14px 0',
                letterSpacing: '-0.01em',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSuggestions([]);
                  searchInputRef.current?.focus();
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: '#9CA3AF',
                  padding: '4px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  flexShrink: 0,
                }}
              >
                <X size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSearchSubmit()}
              style={{
                padding: '8px 20px',
                borderRadius: '10px',
                backgroundColor: '#7E22CE',
                color: '#FFFFFF',
                border: 'none',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flexShrink: 0,
                boxShadow: '0 2px 10px rgba(126, 34, 206, 0.3)',
                transition: 'background-color 0.15s ease',
                whiteSpace: 'nowrap',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#6B21A8')}
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#7E22CE')}
            >
              <Search size={14} />
              <span>Search</span>
            </button>
          </div>

          {/* Quick Tag Shortcuts — shown when no query typed */}
          {!searchQuery && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '14px',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: '12px', color: '#9CA3AF', fontWeight: 600, marginRight: '4px' }}>
                Popular:
              </span>
              {QUICK_SEARCHES.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => handleSearchSubmit(tag)}
                  style={{
                    padding: '5px 13px',
                    borderRadius: '20px',
                    backgroundColor: '#F3E8FF',
                    border: '1px solid #E9D5FF',
                    color: '#7E22CE',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = '#7E22CE';
                    e.currentTarget.style.color = '#FFFFFF';
                    e.currentTarget.style.borderColor = '#7E22CE';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = '#F3E8FF';
                    e.currentTarget.style.color = '#7E22CE';
                    e.currentTarget.style.borderColor = '#E9D5FF';
                  }}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {/* Live Suggestions */}
          {searchQuery.trim().length >= 2 && (
            <div style={{ marginTop: '12px' }}>
              {suggestionsLoading ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '12px 4px',
                    color: '#9CA3AF',
                    fontSize: '13px',
                  }}
                >
                  <div
                    style={{
                      width: '16px',
                      height: '16px',
                      borderRadius: '50%',
                      border: '2.5px solid #C084FC',
                      borderTopColor: 'transparent',
                      flexShrink: 0,
                      animation: 'navbar-search-spin 0.65s linear infinite',
                    }}
                  />
                  Searching for &ldquo;{searchQuery}&rdquo;&hellip;
                </div>
              ) : suggestions.length > 0 ? (
                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: '1.5px solid #EDE9FE',
                    borderRadius: '14px',
                    overflow: 'hidden',
                    boxShadow: '0 6px 24px rgba(109, 40, 217, 0.08)',
                  }}
                >
                  {/* Suggestions header */}
                  <div
                    style={{
                      padding: '10px 16px 7px',
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#9CA3AF',
                      textTransform: 'uppercase',
                      letterSpacing: '0.07em',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <Sparkles size={11} color="#C084FC" />
                    Products matching &ldquo;{searchQuery}&rdquo;
                  </div>

                  {/* Individual suggestion rows */}
                  {suggestions.map((prod, i) => {
                    const imgUrl =
                      prod.images?.find((img) => img.isPrimary)?.imageUrl ||
                      prod.images?.[0]?.imageUrl ||
                      prod.image ||
                      '/images/storefront/prod-gold-rope.jpg';
                    const price = prod.salePrice ?? prod.price ?? 0;
                    const originalPrice = prod.price ?? null;
                    const hasDiscount = originalPrice && Number(prod.salePrice) < Number(originalPrice);

                    return (
                      <button
                        key={prod.id || i}
                        type="button"
                        onClick={() => handleSuggestionClick(prod)}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '14px',
                          padding: '11px 16px',
                          backgroundColor: 'transparent',
                          border: 'none',
                          borderTop: i === 0 ? '1px solid #F3F4F6' : '1px solid #FAF5FF',
                          cursor: 'pointer',
                          textAlign: 'left',
                          transition: 'background-color 0.12s ease',
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FAF5FF')}
                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                      >
                        <img
                          src={imgUrl}
                          alt={prod.name}
                          style={{
                            width: '44px',
                            height: '44px',
                            borderRadius: '10px',
                            objectFit: 'cover',
                            flexShrink: 0,
                            border: '1px solid #EDE9FE',
                            backgroundColor: '#FAF5FF',
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: '13.5px',
                              fontWeight: 700,
                              color: '#1E1B4B',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {prod.name}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#9CA3AF', marginTop: '2px' }}>
                            {prod.subcategory?.category?.name || prod.category || 'Product'}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#7E22CE' }}>
                            ₹{Number(price).toLocaleString('en-IN')}
                          </div>
                          {hasDiscount && (
                            <div style={{ fontSize: '11px', color: '#9CA3AF', textDecoration: 'line-through' }}>
                              ₹{Number(originalPrice).toLocaleString('en-IN')}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  {/* View all results footer */}
                  <button
                    type="button"
                    onClick={() => handleSearchSubmit()}
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      backgroundColor: '#FAF5FF',
                      border: 'none',
                      borderTop: '1.5px solid #EDE9FE',
                      cursor: 'pointer',
                      color: '#7E22CE',
                      fontSize: '13px',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      transition: 'background-color 0.12s ease',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#EDE9FE')}
                    onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#FAF5FF')}
                  >
                    <Search size={13} />
                    View all results for &ldquo;{searchQuery}&rdquo; &rarr;
                  </button>
                </div>
              ) : (
                <div style={{ padding: '12px 4px', color: '#9CA3AF', fontSize: '13px' }}>
                  No products found for{' '}
                  <b style={{ color: '#6B7280' }}>&ldquo;{searchQuery}&rdquo;</b> — try a different keyword.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Slide-in Mobile Sidebar Drawer */}
      <MobileSidebarDrawer
        isOpen={isMobileDrawerOpen}
        onClose={() => setIsMobileDrawerOpen(false)}
        user={customerUser}
        onLogout={handleLogout}
      />

      <style jsx global>{`
        @keyframes navbar-search-spin {
          to { transform: rotate(360deg); }
        }
        @media (max-width: 1150px) {
          .header-center-nav {
            display: none !important;
          }
          .header-mobile-toggle-btn {
            display: inline-flex !important;
          }
        }
        @media (max-width: 900px) {
          .header-wishlist-link {
            display: none !important;
          }
          .header-action-text {
            display: none !important;
          }
          .header-brand-logo-img {
            height: 36px !important;
          }
          .header-brand-name {
            font-size: 0.82rem !important;
          }
        }
        @media (max-width: 640px) {
          .header-main-container {
            padding: 8px 14px !important;
            gap: 8px !important;
          }
          .header-brand-logo-img {
            height: 33px !important;
          }
          .header-brand-name {
            font-size: 0.76rem !important;
          }
          .navbar-search-panel > div {
            padding: 14px 14px 18px !important;
          }
        }
        @media (max-width: 380px) {
          .header-main-container {
            padding: 7px 10px !important;
            gap: 6px !important;
          }
          .header-brand-logo-img {
            height: 29px !important;
          }
          .header-brand-name {
            font-size: 0.7rem !important;
          }
        }
      `}</style>
    </header>
  );
}
