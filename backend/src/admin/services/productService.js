import { Op } from 'sequelize';
import sequelize from '../../config/database.js';
import {
  Product,
  ProductImage,
  ProductVariant,
  Category,
  Subcategory,
  Color,
  Size,
  Attribute,
  AttributeValue,
  ProductAttributeValue,
  CartItem,
  ProductInterest,
  AuditLog,
} from '../../models/index.js';
import { PRODUCT_STATUS } from '../../models/Product.js';
import meiliService from '../../services/meiliService.js';
import r2Service from '../../services/r2Service.js';
import AppError from '../../utils/customError.js';
import logger from '../../config/logger.js';

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/--+/g, '-');
}

export const productService = {
  /**
   * List products with server-side pagination, search, filters, and sorting
   */
  async listProducts({
    page = 1,
    limit = 20,
    search,
    categoryId,
    subcategoryId,
    status,
    stockStatus,
    minPrice,
    maxPrice,
    minStock,
    maxStock,
    minDiscount,
    maxDiscount,
    brand,
    isFeatured,
    isBestSeller,
    isBulk,
    tags,
    startDate,
    endDate,
    sort = 'newest',
  }) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 20));
    const offset = (pageNum - 1) * limitNum;

    const where = {};
    const subcategoryWhere = {};

    // Search by Name or SKU or Brand
    if (search && search.trim()) {
      const q = `%${search.trim().toLowerCase()}%`;
      where[Op.or] = [
        { name: { [Op.iLike]: q } },
        { sku: { [Op.iLike]: q } },
        { brand: { [Op.iLike]: q } },
      ];
    }

    // Filter by Subcategory or Category
    if (subcategoryId) {
      where.subcategoryId = subcategoryId;
    } else if (categoryId) {
      subcategoryWhere.categoryId = categoryId;
    }

    // Filter by Status
    if (status && Object.values(PRODUCT_STATUS).includes(status)) {
      where.status = status;
    }

    // Filter by Stock Status
    if (stockStatus) {
      if (stockStatus === 'in_stock') {
        where.stock = { [Op.gt]: sequelize.fn('COALESCE', sequelize.col('Product.lowStockThreshold'), 5) };
      } else if (stockStatus === 'low_stock') {
        where[Op.and] = [
          { stock: { [Op.gt]: 0 } },
          sequelize.where(sequelize.col('Product.stock'), '<=', sequelize.fn('COALESCE', sequelize.col('Product.lowStockThreshold'), 5)),
        ];
      } else if (stockStatus === 'out_of_stock') {
        where.stock = { [Op.lte]: 0 };
      }
    }

    // Custom Min / Max Stock Range
    if (minStock !== undefined && minStock !== '') {
      where.stock = { ...(where.stock || {}), [Op.gte]: parseInt(minStock, 10) || 0 };
    }
    if (maxStock !== undefined && maxStock !== '') {
      where.stock = { ...(where.stock || {}), [Op.lte]: parseInt(maxStock, 10) || 0 };
    }

    // Filter by Price Range
    if (minPrice !== undefined && minPrice !== '') {
      where.salePrice = { ...(where.salePrice || {}), [Op.gte]: parseFloat(minPrice) };
    }
    if (maxPrice !== undefined && maxPrice !== '') {
      where.salePrice = { ...(where.salePrice || {}), [Op.lte]: parseFloat(maxPrice) };
    }

    // Filter by Discount %
    if (minDiscount !== undefined && minDiscount !== '') {
      where.discountPercent = { ...(where.discountPercent || {}), [Op.gte]: parseInt(minDiscount, 10) || 0 };
    }
    if (maxDiscount !== undefined && maxDiscount !== '') {
      where.discountPercent = { ...(where.discountPercent || {}), [Op.lte]: parseInt(maxDiscount, 10) || 100 };
    }

    // Filter by Brand
    if (brand && brand.trim()) {
      where.brand = { [Op.iLike]: `%${brand.trim()}%` };
    }

    // Filter by Badges / Flags
    if (isFeatured !== undefined && isFeatured !== '') {
      where.isFeatured = String(isFeatured) === 'true';
    }
    if (isBestSeller !== undefined && isBestSeller !== '') {
      where.isBestSeller = String(isBestSeller) === 'true';
    }
    if (isBulk !== undefined && isBulk !== '') {
      where.isBulk = String(isBulk) === 'true';
    }

    // Filter by Tags (JSON column)
    if (tags && tags.trim()) {
      where.tags = {
        [Op.or]: [
          sequelize.literal(`"Product"."tags"::text ILIKE '%${tags.trim()}%'`),
        ],
      };
    }

    // Filter by Date Range (createdAt)
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) {
        where.createdAt[Op.gte] = new Date(startDate);
      }
      if (endDate) {
        const endD = new Date(endDate);
        endD.setHours(23, 59, 59, 999);
        where.createdAt[Op.lte] = endD;
      }
    }

    // Sort order
    let order = [['createdAt', 'DESC']];
    if (sort === 'oldest') order = [['createdAt', 'ASC']];
    if (sort === 'price_asc') order = [['salePrice', 'ASC']];
    if (sort === 'price_desc') order = [['salePrice', 'DESC']];
    if (sort === 'name_asc') order = [['name', 'ASC']];
    if (sort === 'name_desc') order = [['name', 'DESC']];
    if (sort === 'stock_desc') order = [['stock', 'DESC']];
    if (sort === 'stock_asc') order = [['stock', 'ASC']];
    if (sort === 'discount_desc') order = [['discountPercent', 'DESC']];
    if (sort === 'rating_desc') order = [['rating', 'DESC']];

    const hasSubWhere = Object.keys(subcategoryWhere).length > 0;
    const subInclude = {
      model: Subcategory,
      as: 'subcategory',
      where: hasSubWhere ? subcategoryWhere : undefined,
      required: hasSubWhere,
      include: [
        {
          model: Category,
          as: 'category',
          attributes: ['id', 'name', 'slug'],
        },
      ],
      attributes: ['id', 'name', 'slug', 'categoryId'],
    };

    const { count, rows } = await Product.findAndCountAll({
      where,
      attributes: [
        'id',
        'name',
        'sku',
        'slug',
        'brand',
        'price',
        'salePrice',
        'discountPercent',
        'stock',
        'lowStockThreshold',
        'status',
        'isActive',
        'isFeatured',
        'isBestSeller',
        'isBulk',
        'minOrderQuantity',
        'minCartValue',
        'tags',
        'createdAt',
      ],
      include: [
        subInclude,
        {
          model: ProductImage,
          as: 'images',
          attributes: ['id', 'imageUrl', 'isPrimary', 'displayOrder'],
          required: false,
        },
        {
          model: ProductVariant,
          as: 'variants',
          attributes: ['id', 'name', 'sku', 'stock', 'salePrice', 'mrp', 'colorId', 'sizeId'],
          required: false,
        },
      ],
      order,
      limit: limitNum,
      offset,
      distinct: true,
    });

    return {
      products: rows,
      pagination: {
        total: count,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(count / limitNum) || 1,
      },
    };
  },

  /**
   * Get product by ID with full details
   */
  async getProductById(id) {
    const product = await Product.findByPk(id, {
      include: [
        {
          model: Subcategory,
          as: 'subcategory',
          include: [
            {
              model: Category,
              as: 'category',
            },
          ],
        },
        {
          model: ProductImage,
          as: 'images',
          include: [{ model: Color, as: 'color', attributes: ['id', 'name', 'hexCode'] }],
        },
        {
          model: ProductVariant,
          as: 'variants',
          include: [
            { model: Color, as: 'color' },
            { model: Size, as: 'size' },
          ],
        },
        {
          model: AttributeValue,
          as: 'attributeValues',
          include: [{ model: Attribute, as: 'attribute' }],
        },
      ],
      order: [
        [{ model: ProductImage, as: 'images' }, 'isPrimary', 'DESC'],
        [{ model: ProductImage, as: 'images' }, 'displayOrder', 'ASC'],
        [{ model: ProductVariant, as: 'variants' }, 'displayOrder', 'ASC'],
      ],
    });

    if (!product) {
      throw AppError.notFound('Product not found');
    }

    return product;
  },

  /**
   * Create single product with all 11 sections
   */
  async createProduct({
    name,
    title,
    sku,
    slug,
    categoryId,
    subcategoryId,
    shortDescription,
    description,
    brand = 'ThePurple',
    specifications,
    careInstructions,
    price,
    regularPrice,
    salePrice,
    sellingPrice,
    discountPercent,
    taxRate = 0,
    hsnCode,
    stock = 0,
    stockQuantity,
    lowStockThreshold = 5,
    status = PRODUCT_STATUS.DRAFT,
    seoTitle,
    seoDescription,
    seoKeywords,
    weightGrams,
    lengthCm,
    widthCm,
    heightCm,
    tags = [],
    badge = null,
    isFeatured = false,
    isBestSeller = false,
    isBulk = false,
    minOrderQuantity = 1,
    minCartValue = null,
    images = [],
    variants = [],
    attributeValueIds = [],
    colorIds = [],
    sizeIds = [],
    adminId,
    ipAddress,
  }) {
    const finalName = (name || title || '').trim();
    if (!finalName) throw AppError.badRequest('Product name/title is required');
    if (!sku || !sku.trim()) throw AppError.badRequest('SKU is required');

    let resolvedSubcategoryId = subcategoryId;
    if (!resolvedSubcategoryId && categoryId) {
      const existingSub = await Subcategory.findOne({ where: { categoryId } });
      if (existingSub) {
        resolvedSubcategoryId = existingSub.id;
      } else {
        const cat = await Category.findByPk(categoryId);
        if (cat) {
          const newSub = await Subcategory.create({
            categoryId: cat.id,
            name: `${cat.name} General`,
            slug: `${cat.slug}-general`,
            isActive: true,
          });
          resolvedSubcategoryId = newSub.id;
        }
      }
    }

    if (!resolvedSubcategoryId) throw AppError.badRequest('Subcategory or Category is required');

    const rawPrice = price !== undefined && price !== '' && price !== null ? price : regularPrice;
    const rawSalePrice = salePrice !== undefined && salePrice !== '' && salePrice !== null ? salePrice : sellingPrice;

    const hasVariants = Array.isArray(variants) && variants.length > 0;
    let numPrice = rawPrice !== undefined && rawPrice !== '' && rawPrice !== null ? parseFloat(rawPrice) : NaN;
    let numSalePrice = rawSalePrice !== undefined && rawSalePrice !== '' && rawSalePrice !== null ? parseFloat(rawSalePrice) : NaN;

    if ((isNaN(numPrice) || numPrice < 0) && hasVariants) {
      const firstValidVar = variants.find((v) => v.mrp !== undefined && v.mrp !== '' && v.mrp !== null && !isNaN(parseFloat(v.mrp)));
      if (firstValidVar) {
        numPrice = parseFloat(firstValidVar.mrp);
      }
    }
    if (isNaN(numSalePrice)) {
      if (hasVariants) {
        const firstValidSale = variants.find((v) => v.salePrice !== undefined && v.salePrice !== '' && v.salePrice !== null && !isNaN(parseFloat(v.salePrice)));
        numSalePrice = firstValidSale ? parseFloat(firstValidSale.salePrice) : numPrice;
      } else {
        numSalePrice = numPrice;
      }
    }

    if (isNaN(numPrice) || numPrice < 0) throw AppError.badRequest('Price (MRP) must be a positive number');
    if (isNaN(numSalePrice) || numSalePrice < 0) throw AppError.badRequest('Sale price must be a positive number');
    if (numSalePrice > numPrice) {
      throw AppError.badRequest(`Selling price (${numSalePrice}) cannot exceed MRP (${numPrice})`);
    }

    const calculatedDiscount = numPrice > 0 ? Math.round(((numPrice - numSalePrice) / numPrice) * 100) : 0;
    const finalStock = stockQuantity !== undefined ? parseInt(stockQuantity, 10) || 0 : parseInt(stock, 10) || 0;
    const finalMinCartValue = minCartValue !== undefined && minCartValue !== null && minCartValue !== '' && !isNaN(parseFloat(minCartValue)) && parseFloat(minCartValue) > 0
      ? parseFloat(minCartValue)
      : null;

    // Helper to validate UUID strings so invalid formats never crash Sequelize / Postgres
    const isUuid = (val) => Boolean(val && typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val.trim()));

    // Verify subcategory exists
    const subcategory = await Subcategory.findByPk(resolvedSubcategoryId, {
      include: [{ model: Category, as: 'category' }],
    });
    if (!subcategory) {
      throw AppError.badRequest('Selected subcategory does not exist');
    }

    const cleanSku = sku.trim().toUpperCase();
    const existingSku = await Product.findOne({ where: { sku: cleanSku } });
    if (existingSku) {
      throw AppError.badRequest(`Product SKU "${cleanSku}" already exists`);
    }

    let finalSlug = slug && slug.trim() ? slugify(slug) : slugify(finalName);
    const existingSlug = await Product.findOne({ where: { slug: finalSlug }, paranoid: false });
    if (existingSlug) {
      finalSlug = `${finalSlug}-${Math.random().toString(36).substring(2, 7)}`;
    }

    // Purge any existing soft-deleted product with matching SKU or slug so MySQL unique index won't collide
    await Product.destroy({
      where: {
        [Op.or]: [{ sku: cleanSku }, { slug: finalSlug }],
        deletedAt: { [Op.ne]: null },
      },
      force: true,
    }).catch(() => {});

    const transaction = await sequelize.transaction();

    try {
      const product = await Product.create(
        {
          name: finalName,
          sku: cleanSku,
          slug: finalSlug,
          subcategoryId: resolvedSubcategoryId,
          shortDescription: shortDescription || null,
          description: description || null,
          brand: brand || 'ThePurple',
          specifications: specifications || null,
          careInstructions: careInstructions || null,
          price: numPrice,
          salePrice: numSalePrice,
          discountPercent: discountPercent !== undefined ? parseInt(discountPercent, 10) : calculatedDiscount,
          taxRate: taxRate ? parseFloat(taxRate) : 0,
          hsnCode: hsnCode || null,
          stock: finalStock,
          lowStockThreshold: parseInt(lowStockThreshold, 10) || 5,
          status,
          publishedAt: status === PRODUCT_STATUS.PUBLISHED ? new Date() : null,
          seoTitle: seoTitle || finalName,
          seoDescription: seoDescription || shortDescription || null,
          seoKeywords: seoKeywords || null,
          weightGrams: weightGrams && !isNaN(parseFloat(weightGrams)) ? parseFloat(weightGrams) : null,
          lengthCm: lengthCm && !isNaN(parseFloat(lengthCm)) ? parseFloat(lengthCm) : null,
          widthCm: widthCm && !isNaN(parseFloat(widthCm)) ? parseFloat(widthCm) : null,
          heightCm: heightCm && !isNaN(parseFloat(heightCm)) ? parseFloat(heightCm) : null,
          tags: Array.isArray(tags) ? tags : [],
          colorIds: Array.isArray(colorIds) ? colorIds : [],
          sizeIds: Array.isArray(sizeIds) ? sizeIds : [],
          badge: badge ? String(badge).trim() : null,
          isFeatured: Boolean(isFeatured),
          isBestSeller: Boolean(isBestSeller),
          isBulk: Boolean(isBulk),
          minOrderQuantity: Boolean(isBulk) ? Math.max(1, parseInt(minOrderQuantity, 10) || 1) : 1,
          minCartValue: finalMinCartValue,
          isActive: status === PRODUCT_STATUS.PUBLISHED,
        },
        { transaction }
      );

      // Create Images
      if (Array.isArray(images) && images.length > 0) {
        for (let i = 0; i < images.length; i++) {
          const img = images[i];
          const imgUrl = typeof img === 'string' ? img : img.imageUrl;
          if (imgUrl && typeof imgUrl === 'string' && imgUrl.trim()) {
            const imgColor = typeof img === 'object' && img.colorId && isUuid(img.colorId) ? img.colorId.trim() : null;
            await ProductImage.create(
              {
                productId: product.id,
                imageUrl: imgUrl.trim(),
                r2Key: typeof img === 'object' ? img.r2Key || null : null,
                altText: typeof img === 'object' ? img.altText || product.name : product.name,
                displayOrder: typeof img === 'object' && img.displayOrder !== undefined ? img.displayOrder : i,
                isPrimary: typeof img === 'object' && img.isPrimary !== undefined ? img.isPrimary : i === 0,
                colorId: imgColor,
              },
              { transaction }
            );
          }
        }
      }

      // Create Variants (Deduplicated, sanitized numbers and UUIDs)
      if (Array.isArray(variants) && variants.length > 0) {
        const seenSkus = new Set();
        for (let i = 0; i < variants.length; i++) {
          const v = variants[i];
          if (!v) continue;

          let variantSku = (v.sku && String(v.sku).trim().toUpperCase()) || `${product.sku}-V${i + 1}`;
          if (seenSkus.has(variantSku)) {
            variantSku = `${product.sku}-V${i + 1}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
          }
          seenSkus.add(variantSku);

          // Check against existing variants in DB to prevent unique constraint crashes
          const collision = await ProductVariant.findOne({ where: { sku: variantSku } });
          if (collision) {
            variantSku = `${variantSku}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
          }

          const vMrp = v.mrp !== undefined && v.mrp !== '' && v.mrp !== null && !isNaN(parseFloat(v.mrp)) ? parseFloat(v.mrp) : numPrice;
          const vSale = v.salePrice !== undefined && v.salePrice !== '' && v.salePrice !== null && !isNaN(parseFloat(v.salePrice)) ? parseFloat(v.salePrice) : vMrp;
          if (vSale > vMrp) {
            throw AppError.badRequest(`Variant ${variantSku} selling price (${vSale}) cannot exceed its MRP (${vMrp})`);
          }
          const vStock = v.stock !== undefined && v.stock !== '' && !isNaN(parseInt(v.stock, 10)) ? Math.max(0, parseInt(v.stock, 10)) : 0;
          const vColor = isUuid(v.colorId) ? v.colorId.trim() : null;
          const vSize = isUuid(v.sizeId) ? v.sizeId.trim() : null;

          await ProductVariant.create(
            {
              productId: product.id,
              sku: variantSku,
              colorId: vColor,
              sizeId: vSize,
              name: v.name ? String(v.name).trim() : null,
              mrp: vMrp,
              salePrice: vSale,
              stock: vStock,
              imageUrl: v.imageUrl || null,
              isActive: v.isActive !== undefined ? Boolean(v.isActive) : true,
              displayOrder: i,
            },
            { transaction }
          );
        }
      }

      // Link Attributes
      if (Array.isArray(attributeValueIds) && attributeValueIds.length > 0) {
        for (const attrValId of attributeValueIds) {
          await ProductAttributeValue.create(
            {
              productId: product.id,
              attributeValueId: attrValId,
            },
            { transaction }
          );
        }
      }

      await transaction.commit();

      // Record Audit Log
      await AuditLog.create({
        adminId,
        action: 'PRODUCT_CREATED',
        entity: 'Product',
        entityId: product.id,
        metadata: { name: product.name, sku: product.sku, status: product.status },
        ipAddress: ipAddress || null,
      });

      // Synchronize Meilisearch index asynchronously
      this.syncProductToMeilisearch(product.id).catch((err) => {
        logger.warn(`Background Meilisearch sync failed for product ${product.id}: ${err.message}`);
      });

      return await this.getProductById(product.id);
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  },

  /**
   * Update product
   */
  async updateProduct(
    id,
    {
      name,
      sku,
      slug,
      subcategoryId,
      shortDescription,
      description,
      brand,
      specifications,
      careInstructions,
      price,
      salePrice,
      discountPercent,
      taxRate,
      hsnCode,
      stock,
      lowStockThreshold,
      status,
      seoTitle,
      seoDescription,
      seoKeywords,
      weightGrams,
      lengthCm,
      widthCm,
      heightCm,
      tags,
      badge,
      isFeatured,
      isBestSeller,
      isBulk,
      minOrderQuantity,
      minCartValue,
      images,
      variants,
      attributeValueIds,
      colorIds,
      sizeIds,
      adminId,
      ipAddress,
    }
  ) {
    const product = await Product.findByPk(id);
    if (!product) throw AppError.notFound('Product not found');

    const updates = {};

    if (name) updates.name = name.trim();
    if (sku) {
      const cleanSku = sku.trim().toUpperCase();
      if (cleanSku !== product.sku) {
        const existing = await Product.findOne({
          where: { sku: cleanSku, id: { [Op.ne]: id } },
        });
        if (existing) throw AppError.badRequest(`SKU "${cleanSku}" is already used by another product`);
        updates.sku = cleanSku;
      }
    }

    if (slug) {
      const cleanSlug = slugify(slug);
      if (cleanSlug !== product.slug) {
        const existing = await Product.findOne({
          where: { slug: cleanSlug, id: { [Op.ne]: id } },
        });
        if (existing) throw AppError.badRequest(`Slug "${cleanSlug}" is already in use`);
        updates.slug = cleanSlug;
      }
    }

    if (subcategoryId) {
      const sub = await Subcategory.findByPk(subcategoryId);
      if (!sub) throw AppError.badRequest('Subcategory not found');
      updates.subcategoryId = subcategoryId;
    }

    const hasValidPrice = price !== undefined && price !== '' && price !== null && !isNaN(parseFloat(price));
    const hasValidSale = salePrice !== undefined && salePrice !== '' && salePrice !== null && !isNaN(parseFloat(salePrice));

    let currentPrice = hasValidPrice ? parseFloat(price) : parseFloat(product.price);
    let currentSalePrice = hasValidSale ? parseFloat(salePrice) : parseFloat(product.salePrice);

    if (!hasValidPrice && Array.isArray(variants) && variants.length > 0) {
      const firstValidVar = variants.find((v) => v.mrp !== undefined && v.mrp !== '' && v.mrp !== null && !isNaN(parseFloat(v.mrp)));
      if (firstValidVar) {
        currentPrice = parseFloat(firstValidVar.mrp);
      }
    }
    if (!hasValidSale && Array.isArray(variants) && variants.length > 0) {
      const firstValidSale = variants.find((v) => v.salePrice !== undefined && v.salePrice !== '' && v.salePrice !== null && !isNaN(parseFloat(v.salePrice)));
      if (firstValidSale) {
        currentSalePrice = parseFloat(firstValidSale.salePrice);
      }
    }

    if (currentSalePrice > currentPrice) {
      throw AppError.badRequest(`Selling price (${currentSalePrice}) cannot exceed MRP (${currentPrice})`);
    }

    if (hasValidPrice || (!hasValidPrice && Array.isArray(variants) && variants.length > 0)) {
      updates.price = currentPrice;
    }
    if (hasValidSale || (!hasValidSale && Array.isArray(variants) && variants.length > 0)) {
      updates.salePrice = currentSalePrice;
    }
    if (discountPercent !== undefined) {
      updates.discountPercent = parseInt(discountPercent, 10);
    } else if (hasValidPrice || hasValidSale || Array.isArray(variants)) {
      updates.discountPercent =
        currentPrice > 0 ? Math.round(((currentPrice - currentSalePrice) / currentPrice) * 100) : 0;
    }

    if (shortDescription !== undefined) updates.shortDescription = shortDescription;
    if (description !== undefined) updates.description = description;
    if (brand !== undefined) updates.brand = brand;
    if (specifications !== undefined) updates.specifications = specifications;
    if (careInstructions !== undefined) updates.careInstructions = careInstructions;
    if (taxRate !== undefined) updates.taxRate = parseFloat(taxRate) || 0;
    if (hsnCode !== undefined) updates.hsnCode = hsnCode;
    if (stock !== undefined) updates.stock = parseInt(stock, 10);
    if (lowStockThreshold !== undefined) updates.lowStockThreshold = parseInt(lowStockThreshold, 10);

    if (status) {
      if (!Object.values(PRODUCT_STATUS).includes(status)) throw AppError.badRequest('Invalid status');
      updates.status = status;
      updates.isActive = status === PRODUCT_STATUS.PUBLISHED;
      if (status === PRODUCT_STATUS.PUBLISHED && !product.publishedAt) {
        updates.publishedAt = new Date();
      }
    }

    if (seoTitle !== undefined) updates.seoTitle = seoTitle;
    if (seoDescription !== undefined) updates.seoDescription = seoDescription;
    if (seoKeywords !== undefined) updates.seoKeywords = seoKeywords;
    if (weightGrams !== undefined) updates.weightGrams = weightGrams ? parseFloat(weightGrams) : null;
    if (lengthCm !== undefined) updates.lengthCm = lengthCm ? parseFloat(lengthCm) : null;
    if (widthCm !== undefined) updates.widthCm = widthCm ? parseFloat(widthCm) : null;
    if (heightCm !== undefined) updates.heightCm = heightCm ? parseFloat(heightCm) : null;
    if (tags !== undefined) updates.tags = Array.isArray(tags) ? tags : [];
    if (badge !== undefined) updates.badge = badge ? String(badge).trim() : null;
    if (isFeatured !== undefined) updates.isFeatured = Boolean(isFeatured);
    if (isBestSeller !== undefined) updates.isBestSeller = Boolean(isBestSeller);
    if (isBulk !== undefined) updates.isBulk = Boolean(isBulk);
    if (minOrderQuantity !== undefined) updates.minOrderQuantity = Math.max(1, parseInt(minOrderQuantity, 10) || 1);
    if (minCartValue !== undefined) {
      updates.minCartValue = minCartValue !== null && minCartValue !== '' && !isNaN(parseFloat(minCartValue)) && parseFloat(minCartValue) > 0
        ? parseFloat(minCartValue)
        : null;
    }
    if (colorIds !== undefined) updates.colorIds = Array.isArray(colorIds) ? colorIds : [];
    if (sizeIds !== undefined) updates.sizeIds = Array.isArray(sizeIds) ? sizeIds : [];

    const isUuid = (val) => Boolean(val && typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val.trim()));

    const transaction = await sequelize.transaction();

    try {
      await product.update(updates, { transaction });

      // Update Images if provided
      if (Array.isArray(images)) {
        // 1. Fetch existing images to clean up removed images from Cloudflare R2
        const existingImgs = await ProductImage.findAll({ where: { productId: id } });
        const newImgUrls = new Set(
          images.map((img) => (typeof img === 'string' ? img : img.imageUrl)).filter(Boolean)
        );

        const removedImgs = existingImgs.filter((img) => !newImgUrls.has(img.imageUrl));
        for (const rem of removedImgs) {
          if (rem.r2Key || rem.imageUrl) {
            r2Service.deleteImage(rem.r2Key || rem.imageUrl).catch((e) =>
              logger.warn(`R2 image cleanup notice: ${e.message}`)
            );
          }
        }

        await ProductImage.destroy({ where: { productId: id }, transaction });
        for (let i = 0; i < images.length; i++) {
          const img = images[i];
          const imgUrl = typeof img === 'string' ? img : img.imageUrl;
          if (imgUrl && typeof imgUrl === 'string' && imgUrl.trim()) {
            const imgColor = typeof img === 'object' && img.colorId && isUuid(img.colorId) ? img.colorId.trim() : null;
            await ProductImage.create(
              {
                productId: id,
                imageUrl: imgUrl.trim(),
                r2Key: typeof img === 'object' ? img.r2Key || null : null,
                altText: typeof img === 'object' ? img.altText || product.name : product.name,
                displayOrder: typeof img === 'object' && img.displayOrder !== undefined ? img.displayOrder : i,
                isPrimary: typeof img === 'object' && img.isPrimary !== undefined ? img.isPrimary : i === 0,
                colorId: imgColor,
              },
              { transaction }
            );
          }
        }
      }

      // Update Variants if provided (Deduplicated, sanitized numbers and UUIDs)
      if (Array.isArray(variants)) {
        await ProductVariant.destroy({ where: { productId: id }, transaction });
        const seenSkus = new Set();
        for (let i = 0; i < variants.length; i++) {
          const v = variants[i];
          if (!v) continue;

          let variantSku = (v.sku && String(v.sku).trim().toUpperCase()) || `${(product.sku || 'SKU').trim().toUpperCase()}-V${i + 1}`;
          if (seenSkus.has(variantSku)) {
            variantSku = `${product.sku || 'SKU'}-V${i + 1}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
          }
          seenSkus.add(variantSku);

          // Check against existing variants in DB (from other products)
          const collision = await ProductVariant.findOne({ where: { sku: variantSku, productId: { [Op.ne]: id } } });
          if (collision) {
            variantSku = `${variantSku}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
          }

          const vMrp = v.mrp !== undefined && v.mrp !== '' && v.mrp !== null && !isNaN(parseFloat(v.mrp)) ? parseFloat(v.mrp) : currentPrice;
          const vSale = v.salePrice !== undefined && v.salePrice !== '' && v.salePrice !== null && !isNaN(parseFloat(v.salePrice)) ? parseFloat(v.salePrice) : vMrp;
          if (vSale > vMrp) {
            throw AppError.badRequest(`Variant ${variantSku} selling price (${vSale}) cannot exceed its MRP (${vMrp})`);
          }
          const vStock = v.stock !== undefined && v.stock !== '' && !isNaN(parseInt(v.stock, 10)) ? Math.max(0, parseInt(v.stock, 10)) : 0;
          const vColor = isUuid(v.colorId) ? v.colorId.trim() : null;
          const vSize = isUuid(v.sizeId) ? v.sizeId.trim() : null;

          await ProductVariant.create(
            {
              productId: id,
              sku: variantSku,
              colorId: vColor,
              sizeId: vSize,
              name: v.name ? String(v.name).trim() : null,
              mrp: vMrp,
              salePrice: vSale,
              stock: vStock,
              imageUrl: v.imageUrl || null,
              isActive: v.isActive !== undefined ? Boolean(v.isActive) : true,
              displayOrder: i,
            },
            { transaction }
          );
        }
      }

      // Update Attributes if provided
      if (Array.isArray(attributeValueIds)) {
        await ProductAttributeValue.destroy({ where: { productId: id }, transaction });
        for (const attrValId of attributeValueIds) {
          await ProductAttributeValue.create(
            { productId: id, attributeValueId: attrValId },
            { transaction }
          );
        }
      }

      await transaction.commit();

      await AuditLog.create({
        adminId,
        action: 'PRODUCT_UPDATED',
        entity: 'Product',
        entityId: id,
        metadata: updates,
        ipAddress: ipAddress || null,
      });

      this.syncProductToMeilisearch(id).catch((err) => {
        logger.warn(`Background Meilisearch sync failed for product ${id}: ${err.message}`);
      });

      return await this.getProductById(id);
    } catch (err) {
      await transaction.rollback();
      throw err;
    }
  },

  /**
   * Delete single product image from database and Cloudflare R2
   */
  async deleteProductImage(productId, imageId, { adminId, ipAddress } = {}) {
    const image = await ProductImage.findOne({ where: { id: imageId, productId } });
    if (!image) throw AppError.notFound('Product image not found');

    if (image.r2Key || image.imageUrl) {
      await r2Service.deleteImage(image.r2Key || image.imageUrl);
    }

    await image.destroy();

    await AuditLog.create({
      adminId,
      action: 'PRODUCT_IMAGE_DELETED',
      entity: 'ProductImage',
      entityId: imageId,
      metadata: { productId, imageUrl: image.imageUrl, r2Key: image.r2Key },
      ipAddress: ipAddress || null,
    });

    return { message: 'Product image deleted from database and Cloudflare R2 storage' };
  },

  /**
   * Quick status toggle (Publish / Unpublish / Draft)
   */
  async updateProductStatus(id, { status, adminId, ipAddress }) {
    if (!Object.values(PRODUCT_STATUS).includes(status)) {
      throw AppError.badRequest('Invalid product status');
    }

    const product = await Product.findByPk(id);
    if (!product) throw AppError.notFound('Product not found');

    const updates = {
      status,
      isActive: status === PRODUCT_STATUS.PUBLISHED,
    };
    if (status === PRODUCT_STATUS.PUBLISHED && !product.publishedAt) {
      updates.publishedAt = new Date();
    }

    await product.update(updates);

    await AuditLog.create({
      adminId,
      action: status === PRODUCT_STATUS.PUBLISHED ? 'PRODUCT_PUBLISHED' : 'PRODUCT_UNPUBLISHED',
      entity: 'Product',
      entityId: id,
      metadata: { status },
      ipAddress: ipAddress || null,
    });

    this.syncProductToMeilisearch(id).catch((err) => {
      logger.warn(`Background Meilisearch sync failed for product ${id}: ${err.message}`);
    });

    return product;
  },

  /**
   * Soft delete / Archive product & clean up associated images and cache
   */
  async deleteProduct(id, { adminId, ipAddress } = {}) {
    const product = await Product.findByPk(id);
    if (!product) throw AppError.notFound('Product not found');

    // 1. Clean up product images from Cloudflare R2 safely
    try {
      const productImages = await ProductImage.findAll({ where: { productId: id } });
      if (productImages.length > 0) {
        if (r2Service?.deleteMultipleImages) {
          await r2Service.deleteMultipleImages(productImages.map((img) => img.r2Key || img.imageUrl));
        }
        await ProductImage.destroy({ where: { productId: id } });
      }
    } catch (imgErr) {
      logger.warn(`Notice while cleaning images for product ${id}: ${imgErr.message}`);
    }

    // 2. Clean up any related cart items, wishlist/interests, variants and attribute values
    try {
      await CartItem.destroy({ where: { productId: id } }).catch(() => {});
      await ProductInterest.destroy({ where: { productId: id } }).catch(() => {});
      await ProductVariant.destroy({ where: { productId: id } }).catch(() => {});
      await ProductAttributeValue.destroy({ where: { productId: id } }).catch(() => {});
    } catch (cleanupErr) {
      logger.warn(`Notice while cleaning dependent relations for product ${id}: ${cleanupErr.message}`);
    }

    // 3. Delete product permanently from database (force: true so SKU/slug is free for re-import)
    await product.destroy({ force: true });

    // 4. Record audit log
    AuditLog.create({
      adminId: adminId || null,
      action: 'PRODUCT_DELETED',
      entity: 'Product',
      entityId: id,
      metadata: { name: product.name, sku: product.sku },
      ipAddress: ipAddress || null,
    }).catch(() => {});

    // 5. Remove from Meilisearch index
    try {
      const client = meiliService.getClient();
      if (client) {
        const index = await meiliService.getProductsIndex();
        await index.deleteDocument(id);
      }
    } catch (err) {
      logger.warn(`Failed to delete product ${id} from Meilisearch: ${err.message}`);
    }

    return { message: `Product "${product.name}" deleted successfully` };
  },

  /**
   * Bulk delete products or delete all products & clean up R2 images
   */
  async bulkDeleteProducts({ ids = [], all = false, adminId, ipAddress } = {}) {
    let targetIds = [];
    if (all) {
      const allProducts = await Product.findAll({ attributes: ['id'] });
      targetIds = allProducts.map((p) => p.id);
    } else if (Array.isArray(ids) && ids.length > 0) {
      targetIds = ids;
    } else {
      throw AppError.badRequest('Must provide product IDs or set all: true');
    }

    if (targetIds.length === 0) {
      return { message: 'No products to delete', count: 0 };
    }

    // 1. Clean up images from Cloudflare R2 safely
    try {
      const allImages = await ProductImage.findAll({
        where: { productId: { [Op.in]: targetIds } },
      });
      if (allImages.length > 0) {
        if (r2Service?.deleteMultipleImages) {
          await r2Service.deleteMultipleImages(allImages.map((img) => img.r2Key || img.imageUrl));
        }
        await ProductImage.destroy({ where: { productId: { [Op.in]: targetIds } } });
      }
    } catch (imgErr) {
      logger.warn(`Notice while cleaning bulk images: ${imgErr.message}`);
    }

    // 2. Clean up dependencies
    try {
      await CartItem.destroy({ where: { productId: { [Op.in]: targetIds } } }).catch(() => {});
      await ProductInterest.destroy({ where: { productId: { [Op.in]: targetIds } } }).catch(() => {});
      await ProductVariant.destroy({ where: { productId: { [Op.in]: targetIds } } }).catch(() => {});
      await ProductAttributeValue.destroy({ where: { productId: { [Op.in]: targetIds } } }).catch(() => {});
    } catch (depErr) {
      logger.warn(`Notice while cleaning bulk dependent relations: ${depErr.message}`);
    }

    // 3. Delete products permanently (force: true so SKUs and slugs can be re-imported freely)
    const count = await Product.destroy({
      where: {
        id: { [Op.in]: targetIds },
      },
      force: true,
    });

    // 4. Record audit log asynchronously
    AuditLog.create({
      adminId: adminId || null,
      action: 'PRODUCTS_BULK_DELETED',
      entity: 'Product',
      metadata: { count, targetIdsCount: targetIds.length, all },
      ipAddress: ipAddress || null,
    }).catch(() => {});

    // 5. Batch delete from Meilisearch
    try {
      const client = meiliService.getClient();
      if (client) {
        const index = await meiliService.getProductsIndex();
        await index.deleteDocuments(targetIds);
      }
    } catch (err) {
      logger.warn(`Failed to bulk delete products from Meilisearch: ${err.message}`);
    }

    return { message: `Successfully deleted ${count} product(s)`, count };
  },

  /**
   * Synchronize single product document to Meilisearch
   */
  async syncProductToMeilisearch(productId) {
    try {
      const product = await Product.findByPk(productId, {
        include: [
          {
            model: Subcategory,
            as: 'subcategory',
            include: [{ model: Category, as: 'category' }],
          },
          { model: ProductImage, as: 'images' },
          {
            model: ProductVariant,
            as: 'variants',
            include: [
              { model: Color, as: 'color' },
              { model: Size, as: 'size' },
            ],
          },
        ],
      });

      if (!product || product.deletedAt) {
        return;
      }

      const primaryImage = product.images?.find((img) => img.isPrimary) || product.images?.[0];

      const doc = {
        id: product.id,
        name: product.name,
        slug: product.slug,
        sku: product.sku,
        shortDescription: product.shortDescription,
        description: product.description,
        price: parseFloat(product.price),
        salePrice: parseFloat(product.salePrice),
        discountPercent: product.discountPercent,
        stock: product.stock,
        rating: parseFloat(product.rating || 0),
        reviewCount: product.reviewCount || 0,
        status: product.status,
        isActive: product.isActive,
        isFeatured: product.isFeatured,
        isBestSeller: product.isBestSeller,
        isBulk: product.isBulk,
        minOrderQuantity: product.minOrderQuantity || 1,
        tags: product.tags || [],
        category: product.subcategory?.category?.name || '',
        subcategory: product.subcategory?.name || '',
        imageUrl: primaryImage?.imageUrl || '',
        createdAt: product.createdAt?.toISOString(),
      };

      await meiliService.indexProducts([doc]);
    } catch (err) {
      logger.warn(`Meilisearch sync error: ${err.message}`);
    }
  },

  /**
   * Export Products Dataset
   */
  async exportProducts(filters = {}) {
    const result = await this.listProducts({
      ...filters,
      page: 1,
      limit: 10000,
    });

    return (result.products || []).map((p) => ({
      sku: p.sku || 'N/A',
      name: p.name,
      slug: p.slug,
      category: p.subcategory?.category?.name || 'Jewellery',
      subcategory: p.subcategory?.name || 'N/A',
      price: parseFloat(p.price || 0),
      salePrice: parseFloat(p.salePrice || p.price || 0),
      discountPercent: p.discountPercent || 0,
      stock: p.stock || 0,
      status: p.status,
      rating: parseFloat(p.rating || 0),
      reviewCount: p.reviewCount || 0,
      isFeatured: p.isFeatured ? 'Yes' : 'No',
      isBestSeller: p.isBestSeller ? 'Yes' : 'No',
      createdAt: p.createdAt,
    }));
  },
};

export default productService;
