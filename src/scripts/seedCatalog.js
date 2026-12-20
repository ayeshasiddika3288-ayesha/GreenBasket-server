import { fileURLToPath } from "node:url";
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";
import { Store } from "../models/Store.js";

const SAMPLE_CATEGORIES = [
  {
    name: "Fresh Vegetables",
    slug: "fresh-vegetables",
    description: "Farm-picked leafy greens, roots, and seasonal vegetables.",
    image:
      "https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=800&q=80",
  },
  {
    name: "Organic Fruits",
    slug: "organic-fruits",
    description: "Juicy seasonal fruits harvested at peak ripeness.",
    image:
      "https://images.unsplash.com/photo-1619566636858-adf3ef46400b?auto=format&fit=crop&w=800&q=80",
  },
  {
    name: "Dairy & Eggs",
    slug: "dairy-eggs",
    description: "Chilled farm milk, artisan yogurt, butter, and free-range eggs.",
    image:
      "https://images.unsplash.com/photo-1628088062854-d1870b4553da?auto=format&fit=crop&w=800&q=80",
  },
  {
    name: "Pantry Staples",
    slug: "pantry-staples",
    description: "Everyday rice, lentils, cooking oils, and aromatic spices.",
    image:
      "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80",
  },
  {
    name: "Bakery & Bread",
    slug: "bakery-bread",
    description: "Warm sourdough loaves, whole-wheat buns, and morning pastries.",
    image:
      "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80",
  },
  {
    name: "Beverages",
    slug: "beverages",
    description: "Cold-pressed juices, tea blends, coffee, and mineral water.",
    image:
      "https://images.unsplash.com/photo-1622483767028-3f66f32aef97?auto=format&fit=crop&w=800&q=80",
  },
];

// Stores are seeded with manager: null so no unauthorized manager assignment occurs.
const SAMPLE_STORES = [
  {
    name: "Harvest Valley Market",
    slug: "harvest-valley-market",
    description: "Neighborhood organic produce and farm-direct dairy grocer.",
    logo: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=600&q=80",
    address: {
      street: "House 14, Road 6",
      area: "Dhanmondi",
      city: "Dhaka",
      postalCode: "1205",
      country: "Bangladesh",
    },
    contact: {
      phone: "+880 1700-112233",
      email: "hello@harvestvalley.local",
    },
    manager: null,
  },
  {
    name: "GreenLeaf Supermart",
    slug: "greenleaf-supermart",
    description: "Full-aisle pantry essentials, fresh bakery, and chilled beverages.",
    logo: "https://images.unsplash.com/photo-1578916171728-46686eac8d58?auto=format&fit=crop&w=600&q=80",
    address: {
      street: "Plot 28, Gulshan Avenue",
      area: "Gulshan",
      city: "Dhaka",
      postalCode: "1212",
      country: "Bangladesh",
    },
    contact: {
      phone: "+880 1700-445566",
      email: "care@greenleaf.local",
    },
    manager: null,
  },
];

const SAMPLE_PRODUCTS = [
  {
    name: "Vine-Ripened Red Tomatoes",
    description: "Crisp, juicy farm-fresh tomatoes ideal for salads, curries, and sauces.",
    image:
      "https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=800&q=80",
    categorySlug: "fresh-vegetables",
    storeSlug: "harvest-valley-market",
    unit: "1 kg",
    regularPrice: 95,
    discountPrice: 78,
    stockQuantity: 42,
  },
  {
    name: "Baby Spinach Leaves",
    description: "Triple-washed tender baby spinach packed fresh every morning.",
    image:
      "https://images.unsplash.com/photo-1576045057995-568f588f82fb?auto=format&fit=crop&w=800&q=80",
    categorySlug: "fresh-vegetables",
    storeSlug: "harvest-valley-market",
    unit: "250 g",
    regularPrice: 65,
    discountPrice: null,
    stockQuantity: 30,
  },
  {
    name: "Honeycrisp Apples",
    description: "Sweet and crunchy imported apples rich in fiber and natural sweetness.",
    image:
      "https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?auto=format&fit=crop&w=800&q=80",
    categorySlug: "organic-fruits",
    storeSlug: "harvest-valley-market",
    unit: "1 kg",
    regularPrice: 320,
    discountPrice: 265,
    stockQuantity: 24,
  },
  {
    name: "Cavendish Bananas",
    description: "Naturally ripened sweet bananas packed for energy and smoothies.",
    image:
      "https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?auto=format&fit=crop&w=800&q=80",
    categorySlug: "organic-fruits",
    storeSlug: "greenleaf-supermart",
    unit: "1 dozen",
    regularPrice: 140,
    discountPrice: 115,
    stockQuantity: 50,
  },
  {
    name: "Pasture-Raised Farm Eggs",
    description: "Protein-rich brown eggs from free-range hens, inspected daily.",
    image:
      "https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?auto=format&fit=crop&w=800&q=80",
    categorySlug: "dairy-eggs",
    storeSlug: "harvest-valley-market",
    unit: "12 pcs",
    regularPrice: 175,
    discountPrice: null,
    stockQuantity: 60,
  },
  {
    name: "Full Cream Fresh Milk",
    description: "Pasteurized chilled whole milk sourced from certified local dairies.",
    image:
      "https://images.unsplash.com/photo-1563636619-e9143da7973b?auto=format&fit=crop&w=800&q=80",
    categorySlug: "dairy-eggs",
    storeSlug: "greenleaf-supermart",
    unit: "1 L",
    regularPrice: 110,
    discountPrice: 95,
    stockQuantity: 35,
  },
  {
    name: "Aged Basmati Rice",
    description: "Long-grain aromatic basmati rice, double-sorted for fluffy texture.",
    image:
      "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80",
    categorySlug: "pantry-staples",
    storeSlug: "greenleaf-supermart",
    unit: "5 kg",
    regularPrice: 780,
    discountPrice: 690,
    stockQuantity: 18,
  },
  {
    name: "Extra Virgin Olive Oil",
    description: "Cold-pressed Mediterranean olive oil for salads and healthy cooking.",
    image:
      "https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=800&q=80",
    categorySlug: "pantry-staples",
    storeSlug: "greenleaf-supermart",
    unit: "500 ml",
    regularPrice: 950,
    discountPrice: 820,
    stockQuantity: 12,
  },
  {
    name: "Artisan Multigrain Sourdough",
    description: "Slow-fermented crusty loaf baked with oats, flax, and whole wheat.",
    image:
      "https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80",
    categorySlug: "bakery-bread",
    storeSlug: "greenleaf-supermart",
    unit: "450 g",
    regularPrice: 240,
    discountPrice: null,
    stockQuantity: 16,
  },
  {
    name: "Cold-Pressed Valencia Orange Juice",
    description: "100% pure squeezed orange juice with zero added sugar or preservatives.",
    image:
      "https://images.unsplash.com/photo-1621506289937-a8e4df240d0b?auto=format&fit=crop&w=800&q=80",
    categorySlug: "beverages",
    storeSlug: "harvest-valley-market",
    unit: "1 L",
    regularPrice: 280,
    discountPrice: 235,
    stockQuantity: 22,
  },
];

/**
 * Development-only catalog seeder. Avoids duplicate categories, stores, and products.
 */
export const seedDevCatalog = async () => {
  const categoryMap = new Map();
  for (const cat of SAMPLE_CATEGORIES) {
    let doc = await Category.findOne({ slug: cat.slug });
    if (!doc) {
      doc = await Category.create(cat);
    }
    categoryMap.set(cat.slug, doc._id);
  }

  const storeMap = new Map();
  for (const store of SAMPLE_STORES) {
    let doc = await Store.findOne({ slug: store.slug });
    if (!doc) {
      doc = await Store.create(store);
    }
    storeMap.set(store.slug, doc._id);
  }

  let createdProducts = 0;
  for (const item of SAMPLE_PRODUCTS) {
    const categoryId = categoryMap.get(item.categorySlug);
    const storeId = storeMap.get(item.storeSlug);
    const existing = await Product.findOne({
      name: item.name,
      store: storeId,
    });
    if (!existing) {
      await Product.create({
        name: item.name,
        description: item.description,
        image: item.image,
        category: categoryId,
        store: storeId,
        unit: item.unit,
        regularPrice: item.regularPrice,
        discountPrice: item.discountPrice,
        stockQuantity: item.stockQuantity,
        isAvailable: item.stockQuantity > 0,
      });
      createdProducts += 1;
    }
  }

  return {
    categories: categoryMap.size,
    stores: storeMap.size,
    createdProducts,
  };
};

const runCli = async () => {
  if (env.nodeEnv === "production" && !process.argv.includes("--force")) {
    console.error(
      "[seed:catalog] Refusing to seed sample development data in production without --force."
    );
    process.exit(1);
  }

  try {
    const dbResult = await connectDatabase();
    if (!dbResult.connected) {
      throw new Error(dbResult.reason || "MongoDB connection failed.");
    }

    const summary = await seedDevCatalog();
    console.log(
      `[seed:catalog] Development catalog ready (${summary.categories} categories, ${summary.stores} stores, ${summary.createdProducts} new products).`
    );
  } catch (error) {
    console.error("[seed:catalog] Error:", error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
};

const isDirectExecution =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
  runCli();
}
