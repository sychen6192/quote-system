"use server";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { productImportSchema, productSchema, type ProductImportRow } from "@/lib/schemas/product";
import { parseQuoteId, toFieldErrors } from "@/lib/schemas/quote";
import {
  deleteAllProducts,
  deleteProduct,
  importProducts,
  previewImport,
  productValues,
  type ImportLine,
} from "@/services/price-list";
import {
  internalError,
  notFound,
  pgConstraintName,
  requireAdmin,
  validationError,
  type ActionFailure,
  type ActionResult,
} from "./types";

// The price list is the company's: everyone who is signed in can read it and
// quote from it, administrators keep it.

export type ProductImportResult = { success: true; lines: ImportLine[] } | ActionFailure;

/** Adds a product, or changes the one with `id`. */
export async function saveProduct(input: unknown, id?: number): Promise<ActionResult> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const productId = id === undefined ? undefined : parseQuoteId(id);
  if (productId === null) return notFound("Product");
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));

  const values = productValues(parsed.data);
  try {
    const [saved] = productId
      ? await db
          .update(products)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(products.id, productId))
          .returning({ id: products.id })
      : await db.insert(products).values(values).returning({ id: products.id });
    return saved ? { success: true, id: saved.id } : notFound("Product");
  } catch (error) {
    if (pgConstraintName(error) === "products_identity_unique") return validationError({ name: ["productTaken"] });
    console.error("saveProduct failed:", error);
    return internalError("saveProduct failed");
  }
}

export async function removeProduct(id: number): Promise<ActionResult> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const productId = parseQuoteId(id);
  if (productId === null) return notFound("Product");
  try {
    return (await deleteProduct(productId)) ? { success: true } : notFound("Product");
  } catch (error) {
    console.error("removeProduct failed:", error);
    return internalError("removeProduct failed");
  }
}

export async function clearPriceList(): Promise<ActionResult> {
  const denied = await requireAdmin();
  if (denied) return denied;
  try {
    await deleteAllProducts();
    return { success: true };
  } catch (error) {
    console.error("clearPriceList failed:", error);
    return internalError("clearPriceList failed");
  }
}

async function runImport(
  input: unknown,
  run: (rows: ProductImportRow[]) => Promise<ImportLine[]>,
  label: string
): Promise<ProductImportResult> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = productImportSchema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  try {
    return { success: true, lines: await run(parsed.data) };
  } catch (error) {
    console.error(`${label} failed:`, error);
    return internalError(`${label} failed`);
  }
}

/** What importProductRows would do with each line; changes nothing. */
export async function previewProductRows(rows: unknown): Promise<ProductImportResult> {
  return runImport(rows, previewImport, "previewProductRows");
}

/** Adds the lines that are new and changes the products that are not. */
export async function importProductRows(rows: unknown): Promise<ProductImportResult> {
  return runImport(rows, importProducts, "importProductRows");
}
