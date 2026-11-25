'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import AnnouncementBar from '@/components/layout/AnnouncementBar';
import MainHeader from '@/components/layout/MainHeader';
import ProductsPageCarousel from '@/components/products/ProductsPageCarousel';
import ProductsCategoryBar from '@/components/products/ProductsCategoryBar';
import CategoryGridModal from '@/components/products/CategoryGridModal';
import AllProductsCatalog from '@/components/products/AllProductsCatalog';
import Footer from '@/components/layout/Footer';

function ProductsPageContent({ initialCollection = null }) {
  const searchParams = useSearchParams();
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState(() => {
    if (typeof window !== 'undefined' && searchParams) {
      const catParam = searchParams.get('category') || searchParams.get('categories');
      if (catParam) {
        return catParam.includes('||') ? catParam.split('||')[0].trim() : catParam.trim();
      }
    }
    return null;
  });
  const [isCatModalOpen, setIsCatModalOpen] = useState(false);

  // Sync selectedCategory when URL searchParams changes
  // If no category param in URL, clear selected category so filters reset on page revisit
  useEffect(() => {
    if (searchParams) {
      const catParam = searchParams.get('category') || searchParams.get('categories');
      if (catParam) {
        const firstCat = catParam.includes('||') ? catParam.split('||')[0].trim() : catParam.trim();
        setSelectedCategory(firstCat);
      } else {
        // No category in URL — clear the filter so returning to /products shows all products
        setSelectedCategory(null);
      }
    }
  }, [searchParams]);

  // Fetch categories for category strip & modal
  useEffect(() => {
    let isMounted = true;
    async function loadCategories() {
      try {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';
        const res = await fetch(`${apiUrl}/categories`);
        const json = await res.json();
        if (json.success && Array.isArray(json.data?.categories) && isMounted) {
          setCategories(json.data.categories);
        }
      } catch {
        // Fallback
      }
    }
    loadCategories();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleSelectCategory = (catName) => {
    setSelectedCategory(catName);
    const catalogEl = document.getElementById('catalog-products-section');
    if (catalogEl) {
      catalogEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        backgroundColor: '#FCFBFE',
      }}
    >
      {/* 1. Top Announcement Bar */}
      <AnnouncementBar />

      {/* 2. Main Luxury Header */}
      <MainHeader />

      {/* Main Page Area */}
      <main style={{ flex: 1 }}>
        {/* 3. Products Page Carousel Banner */}
        <ProductsPageCarousel
          onOpenCategoryModal={() => setIsCatModalOpen(true)}
          onSelectCategory={handleSelectCategory}
        />

        {/* 4. Products Category Strip / Slider with Images and View All Button */}
        <ProductsCategoryBar
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={handleSelectCategory}
          onOpenAllCategoriesModal={() => setIsCatModalOpen(true)}
        />

        {/* 5. All Products Catalog with Filters, Search & Auto-scroll */}
        <Suspense fallback={<div style={{ padding: '60px 20px', textAlign: 'center', color: '#7E22CE' }}>Loading products catalog...</div>}>
          <AllProductsCatalog
            initialCategory={selectedCategory}
            initialCollection={initialCollection}
            isCategoryModalOpenExternal={isCatModalOpen}
            onCategoryModalClose={() => setIsCatModalOpen(false)}
          />
        </Suspense>
      </main>

      {/* 6. All Categories Grid Modal (Only pure categories with images, no subcategories) */}
      <CategoryGridModal
        isOpen={isCatModalOpen}
        onClose={() => setIsCatModalOpen(false)}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
      />

      {/* 7. Storefront Footer */}
      <Footer />
    </div>
  );
}

export default function ProductsPageView(props) {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FCFBFE', color: '#7E22CE', fontWeight: 700 }}>Loading collection...</div>}>
      <ProductsPageContent {...props} />
    </Suspense>
  );
}
