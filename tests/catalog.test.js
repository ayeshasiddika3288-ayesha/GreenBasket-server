import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import app from "../src/app.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { validateParams, validateQuery } from "../src/middlewares/validate.middleware.js";
import { Category } from "../src/models/Category.js";
import { Product } from "../src/models/Product.js";
import { Store } from "../src/models/Store.js";
import {
  formatProductDTO,
  getPublicProductById,
  listFeaturedProducts,
  listOfferProducts,
  listPublicProducts,
} from "../src/services/catalog.service.js";
import {
  objectIdParamSchema,
  productsQuerySchema,
} from "../src/validators/catalog.validator.js";

const createChain = (result) => ({
  select() {
    return this;
  },
  populate() {
    return this;
  },
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  lean: async () => result,
});

describe("GreenBasket Step 3 — Public Marketplace APIs", () => {
  let server;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  describe("1. Query & ObjectId parameter validation", () => {
    it("validates productsQuerySchema defaults and rejects invalid price ranges or limits", () => {
      const parsed = productsQuerySchema.parse({
        search: "  tomato ",
        sort: "price_asc",
        page: "2",
        limit: "6",
        onOffer: "true",
      });
      assert.equal(parsed.search, "tomato");
      assert.equal(parsed.sort, "price_asc");
      assert.equal(parsed.page, 2);
      assert.equal(parsed.limit, 6);
      assert.equal(parsed.onOffer, true);

      assert.throws(() =>
        productsQuerySchema.parse({ minPrice: "200", maxPrice: "100" })
      );
      assert.throws(() => productsQuerySchema.parse({ limit: "100" }));
      assert.throws(() => productsQuerySchema.parse({ sort: "invalid" }));
    });

    it("validates MongoDB ObjectId parameters", () => {
      const validId = new mongoose.Types.ObjectId().toString();
      assert.equal(objectIdParamSchema.parse({ id: validId }).id, validId);
      assert.throws(() => objectIdParamSchema.parse({ id: "not-a-valid-id" }));
    });
  });

  describe("2. Product DTO formatting", () => {
    it("computes effectivePrice, discountPercentage, and inStock accurately", () => {
      const dto = formatProductDTO({
        _id: new mongoose.Types.ObjectId(),
        name: "Honeycrisp Apples",
        description: "Crisp apples",
        image: "https://example.com/apple.jpg",
        unit: "1 kg",
        regularPrice: 200,
        discountPrice: 150,
        stockQuantity: 10,
        isAvailable: true,
        category: { _id: new mongoose.Types.ObjectId(), name: "Fruits", slug: "fruits" },
        store: { _id: new mongoose.Types.ObjectId(), name: "Fresh Mart", slug: "fresh-mart" },
      });

      assert.equal(dto.hasDiscount, true);
      assert.equal(dto.effectivePrice, 150);
      assert.equal(dto.discountPercentage, 25);
      assert.equal(dto.inStock, true);

      const outOfStockDto = formatProductDTO({
        _id: new mongoose.Types.ObjectId(),
        name: "Milk",
        description: "Whole milk",
        image: "https://example.com/milk.jpg",
        unit: "1 L",
        regularPrice: 100,
        discountPrice: null,
        stockQuantity: 0,
        isAvailable: true,
      });

      assert.equal(outOfStockDto.hasDiscount, false);
      assert.equal(outOfStockDto.effectivePrice, 100);
      assert.equal(outOfStockDto.inStock, false);
    });
  });

  describe("3. Catalog search, filtering, pagination, featured & offers (mocked DB)", () => {
    it("applies search, category/store resolution, and computes pagination metadata", async () => {
      const catId = new mongoose.Types.ObjectId();
      const storeId = new mongoose.Types.ObjectId();
      const prodId = new mongoose.Types.ObjectId();

      const origCatFind = Category.find;
      const origStoreFind = Store.find;
      const origProdCount = Product.countDocuments;
      const origProdFind = Product.find;

      let capturedFilter = null;

      Category.find = () =>
        createChain([{ _id: catId, slug: "fresh-vegetables" }]);
      Store.find = () =>
        createChain([{ _id: storeId, slug: "harvest-valley" }]);
      Product.countDocuments = async (filter) => {
        capturedFilter = filter;
        return 15;
      };
      Product.find = () =>
        createChain([
          {
            _id: prodId,
            name: "Red Tomatoes",
            description: "Fresh tomatoes",
            image: "https://example.com/t.jpg",
            unit: "1 kg",
            regularPrice: 100,
            discountPrice: 80,
            stockQuantity: 20,
            isAvailable: true,
            category: { _id: catId, name: "Fresh Vegetables", slug: "fresh-vegetables" },
            store: { _id: storeId, name: "Harvest Valley", slug: "harvest-valley" },
          },
        ]);

      try {
        const result = await listPublicProducts({
          search: "tomato",
          category: "fresh-vegetables",
          store: "harvest-valley",
          minPrice: 50,
          maxPrice: 150,
          availability: "in_stock",
          onOffer: true,
          sort: "price_asc",
          page: 2,
          limit: 6,
        });

        assert.equal(capturedFilter.category.toString(), catId.toString());
        assert.equal(capturedFilter.store.toString(), storeId.toString());
        assert.equal(capturedFilter.isAvailable, true);
        assert.ok(Array.isArray(capturedFilter.$and));
        assert.equal(result.products.length, 1);
        assert.deepEqual(result.pagination, {
          currentPage: 2,
          totalPages: 3,
          totalProducts: 15,
          limit: 6,
        });
      } finally {
        Category.find = origCatFind;
        Store.find = origStoreFind;
        Product.countDocuments = origProdCount;
        Product.find = origProdFind;
      }
    });

    it("returns empty paginated result when category filter does not match active categories", async () => {
      const origCatFind = Category.find;
      const origStoreFind = Store.find;
      Category.find = () =>
        createChain([{ _id: new mongoose.Types.ObjectId(), slug: "fruits" }]);
      Store.find = () =>
        createChain([{ _id: new mongoose.Types.ObjectId(), slug: "store-a" }]);

      try {
        const result = await listPublicProducts({
          search: "",
          category: "non-existent",
          store: "",
          availability: "all",
          onOffer: false,
          sort: "newest",
          page: 1,
          limit: 12,
        });
        assert.deepEqual(result, {
          products: [],
          pagination: {
            currentPage: 1,
            totalPages: 0,
            totalProducts: 0,
            limit: 12,
          },
        });
      } finally {
        Category.find = origCatFind;
        Store.find = origStoreFind;
      }
    });

    it("sorts special offers by highest discount percentage and filters out inactive stores on detail lookup", async () => {
      const catId = new mongoose.Types.ObjectId();
      const storeId = new mongoose.Types.ObjectId();
      const origCatFind = Category.find;
      const origStoreFind = Store.find;
      const origProdFind = Product.find;
      const origProdFindById = Product.findById;

      Category.find = () => createChain([{ _id: catId, slug: "fruits" }]);
      Store.find = () => createChain([{ _id: storeId, slug: "store-a" }]);
      Product.find = () =>
        createChain([
          {
            _id: new mongoose.Types.ObjectId(),
            name: "10% Off Item",
            description: "Desc",
            image: "https://example.com/1.jpg",
            unit: "1 kg",
            regularPrice: 100,
            discountPrice: 90,
            stockQuantity: 10,
            isAvailable: true,
          },
          {
            _id: new mongoose.Types.ObjectId(),
            name: "30% Off Item",
            description: "Desc",
            image: "https://example.com/2.jpg",
            unit: "1 kg",
            regularPrice: 100,
            discountPrice: 70,
            stockQuantity: 10,
            isAvailable: true,
          },
        ]);

      try {
        const featured = await listFeaturedProducts(4);
        assert.equal(featured.length, 2);

        const offers = await listOfferProducts(2);
        assert.equal(offers[0].name, "30% Off Item");
        assert.equal(offers[0].discountPercentage, 30);

        Product.findById = () =>
          createChain({
            _id: new mongoose.Types.ObjectId(),
            name: "Inactive Store Product",
            category: { _id: catId, isActive: true },
            store: { _id: storeId, isActive: false },
          });

        await assert.rejects(
          () => getPublicProductById(new mongoose.Types.ObjectId().toString()),
          { statusCode: 404 }
        );
      } finally {
        Category.find = origCatFind;
        Store.find = origStoreFind;
        Product.find = origProdFind;
        Product.findById = origProdFindById;
      }
    });
  });

  describe("4. Live Express HTTP behavior when MongoDB is disconnected & validation errors", () => {
    it("returns 503 on public catalog endpoints when MongoDB is disconnected", async () => {
      const endpoints = [
        "/api/products",
        "/api/products/featured",
        "/api/products/offers",
        `/api/products/${new mongoose.Types.ObjectId().toString()}`,
        "/api/categories",
        "/api/stores",
      ];

      for (const path of endpoints) {
        const res = await fetch(`${baseUrl}${path}`);
        assert.equal(res.status, 503, `Expected 503 for ${path}`);
      }
    });

    it("returns 400 on invalid query parameters and invalid ObjectId params", async () => {
      const validationApp = express();
      validationApp.get(
        "/products",
        validateQuery(productsQuerySchema),
        (_req, res) => res.json({ ok: true })
      );
      validationApp.get(
        "/products/:id",
        validateParams(objectIdParamSchema),
        (_req, res) => res.json({ ok: true })
      );
      validationApp.use(errorMiddleware);

      const vServer = await new Promise((resolve) => {
        const s = validationApp.listen(0, () => resolve(s));
      });

      try {
        const vUrl = `http://127.0.0.1:${vServer.address().port}`;
        const badRange = await fetch(`${vUrl}/products?minPrice=300&maxPrice=100`);
        assert.equal(badRange.status, 400);

        const badId = await fetch(`${vUrl}/products/invalid-object-id`);
        assert.equal(badId.status, 400);
      } finally {
        await new Promise((resolve) => vServer.close(resolve));
      }
    });
  });
});
