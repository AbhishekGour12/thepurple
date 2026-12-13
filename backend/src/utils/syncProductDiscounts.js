import sequelize from '../config/database.js';
import logger from '../config/logger.js';

export const syncProductDiscounts = async () => {
  try {
    await sequelize.query(`
      UPDATE "products"
      SET "discountPercent" = CASE
        WHEN "price" > "salePrice" THEN ROUND((("price" - "salePrice") / "price") * 100)
        ELSE 0
      END;
    `);
    // Only backfill NULL variant MRPs for legacy rows; never overwrite custom variant MRPs
    await sequelize.query(`
      UPDATE "product_variants" pv
      SET "mrp" = p."price"
      FROM "products" p
      WHERE pv."productId" = p."id"
        AND pv."mrp" IS NULL;
    `);
    logger.info('Product discounts synchronized (custom variant MRPs preserved).');
  } catch (err) {
    logger.warn('Could not sync product discounts:', err.message);
  }
};
