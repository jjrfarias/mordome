import { MembershipStatus } from "@/generated/prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentSession, isSameOrigin } from "@/lib/auth";
import { getLocalSession, isLocalAuthEnabled } from "@/lib/local-auth";
import { createLocalIngredientGroup, createLocalIngredientOption, listLocalCatalog, listLocalIngredientGroups, updateLocalIngredientOption } from "@/lib/local-catalog";
import { requestAuditMetadata } from "@/lib/audit";
import { recordLocalAudit } from "@/lib/local-audit";

const inputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  priceDelta: z.number().finite().min(0).max(9999.99),
  productIds: z.array(z.string().min(1)).min(1).max(500),
});
const updateSchema = z.object({ optionIds: z.array(z.string().min(1)).min(1).max(500), name: z.string().trim().min(1).max(60), priceDelta: z.number().finite().min(0).max(9999.99) });

export async function GET(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  if (isLocalAuthEnabled()) {
    const session = await getLocalSession();
    if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
    if (!session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
    const options = listLocalCatalog(session.establishment.id).flatMap(product => (listLocalIngredientGroups(product.id) ?? [])
      .filter(group => group.name.toLocaleLowerCase("pt-BR") === "adicionais")
      .flatMap(group => group.options.map(option => ({ ...option, productId: product.id, productName: product.name, groupId: group.id }))));
    return Response.json({ options });
  }
  const session = await getCurrentSession();
  if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  if (!membership || !session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
  const options = await db.ingredientOption.findMany({ where: { group: { product: { organizationId: session.organization.id, active: true }, name: { equals: "Adicionais", mode: "insensitive" } } }, include: { group: { include: { product: { select: { id: true, name: true } } } } }, orderBy: { name: "asc" } });
  return Response.json({ options: options.map(option => ({ id: option.id, name: option.name, priceDelta: Number(option.priceDelta), active: option.active, productId: option.group.product.id, productName: option.group.product.name, groupId: option.groupId })) });
}

export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || new Set(parsed.data.optionIds).size !== parsed.data.optionIds.length) return Response.json({ error: "Informe nome, preço e opções válidas." }, { status: 400 });
  const { optionIds, name, priceDelta } = parsed.data;
  if (isLocalAuthEnabled()) {
    const session = await getLocalSession();
    if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
    if (!session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
    const options = listLocalCatalog(session.establishment.id).flatMap(product => (listLocalIngredientGroups(product.id) ?? []).filter(group => group.name.toLocaleLowerCase("pt-BR") === "adicionais").flatMap(group => group.options.map(option => ({ ...option, productId: product.id, groupId: group.id })))).filter(option => optionIds.includes(option.id));
    if (options.length !== optionIds.length) return Response.json({ error: "Adicional não encontrado." }, { status: 404 });
    if (options.some(option => (listLocalIngredientGroups(option.productId) ?? []).flatMap(group => group.options).some(other => other.id !== option.id && !optionIds.includes(other.id) && other.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR")))) return Response.json({ error: "Já existe um adicional com esse nome em um dos produtos." }, { status: 409 });
    for (const option of options) updateLocalIngredientOption(option.productId, option.groupId, option.id, { name, priceDelta, active: option.active });
    recordLocalAudit({ organizationId: session.organization.id, establishmentId: session.establishment.id, establishmentName: session.establishment.name, actorId: session.user.id, actorName: session.user.name, actorUsername: session.user.username, action: "UPDATE", entityType: "IngredientOption", entityId: optionIds[0], reason: "Edição de adicional compartilhado", after: { optionIds, name, priceDelta }, ...requestAuditMetadata(request) });
    return Response.json({ count: options.length });
  }
  const session = await getCurrentSession();
  if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  if (!membership || !session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
  const options = await db.ingredientOption.findMany({ where: { id: { in: optionIds }, group: { product: { organizationId: session.organization.id }, name: { equals: "Adicionais", mode: "insensitive" } } } });
  if (options.length !== optionIds.length) return Response.json({ error: "Adicional não encontrado." }, { status: 404 });
  const conflicting = await db.ingredientOption.findFirst({ where: { id: { notIn: optionIds }, name: { equals: name, mode: "insensitive" }, groupId: { in: options.map(option => option.groupId) } } });
  if (conflicting) return Response.json({ error: "Já existe um adicional com esse nome em um dos produtos." }, { status: 409 });
  await db.$transaction(async tx => {
    await tx.ingredientOption.updateMany({ where: { id: { in: optionIds } }, data: { name, priceDelta } });
    await tx.auditEvent.create({ data: { organizationId: session.organization.id, establishmentId: session.establishment.id, actorId: session.user.id, action: "UPDATE", entityType: "IngredientOption", entityId: optionIds[0], reason: "Edição de adicional compartilhado", before: { options: options.map(option => ({ id: option.id, name: option.name, priceDelta: Number(option.priceDelta) })) }, after: { optionIds, name, priceDelta }, ...requestAuditMetadata(request) } });
  });
  return Response.json({ count: options.length });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "Origem inválida." }, { status: 403 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Informe nome, preço e ao menos um produto." }, { status: 400 });
  const { name, priceDelta, productIds } = parsed.data;
  if (new Set(productIds).size !== productIds.length) return Response.json({ error: "Há produtos repetidos." }, { status: 400 });

  if (isLocalAuthEnabled()) {
    const session = await getLocalSession();
    if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
    if (!session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
    const groupsByProduct = productIds.map(productId => ({ productId, groups: listLocalIngredientGroups(productId) }));
    if (groupsByProduct.some(item => !item.groups)) return Response.json({ error: "Produto não encontrado." }, { status: 404 });
    if (groupsByProduct.some(item => item.groups?.some(group => group.name.toLocaleLowerCase("pt-BR") === "adicionais" && group.options.some(option => option.name.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"))))) return Response.json({ error: "Esse adicional já existe em um dos produtos selecionados." }, { status: 409 });
    for (const item of groupsByProduct) {
      const group = item.groups!.find(group => group.active && group.name.toLocaleLowerCase("pt-BR") === "adicionais") ?? createLocalIngredientGroup(item.productId, { name: "Adicionais", minSelections: 0, maxSelections: 20 });
      if (!group) return Response.json({ error: "Produto não encontrado." }, { status: 404 });
      createLocalIngredientOption(item.productId, group.id, { name, priceDelta });
    }
    return Response.json({ count: productIds.length }, { status: 201 });
  }

  const session = await getCurrentSession();
  if (!session) return Response.json({ error: "Não autenticado." }, { status: 401 });
  const membership = await db.organizationMembership.findFirst({ where: { userId: session.user.id, organizationId: session.organization.id, status: MembershipStatus.ACTIVE } });
  if (!membership || !session.canManageCatalog) return Response.json({ error: "Acesso negado ao Cardápio." }, { status: 403 });
  const products = await db.product.findMany({ where: { id: { in: productIds }, organizationId: session.organization.id, active: true, isCombo: false }, select: { id: true } });
  if (products.length !== productIds.length) return Response.json({ error: "Um dos produtos não foi encontrado." }, { status: 404 });
  const existing = await db.ingredientOption.findFirst({ where: { name: { equals: name, mode: "insensitive" }, group: { productId: { in: productIds }, name: { equals: "Adicionais", mode: "insensitive" } } } });
  if (existing) return Response.json({ error: "Esse adicional já existe em um dos produtos selecionados." }, { status: 409 });
  await db.$transaction(async tx => {
    for (const productId of productIds) {
      let group = await tx.ingredientGroup.findFirst({ where: { productId, active: true, name: { equals: "Adicionais", mode: "insensitive" } }, orderBy: { createdAt: "asc" } });
      if (!group) group = await tx.ingredientGroup.create({ data: { productId, name: "Adicionais", minSelections: 0, maxSelections: 20 } });
      await tx.ingredientOption.create({ data: { groupId: group.id, name, priceDelta } });
    }
  });
  return Response.json({ count: productIds.length }, { status: 201 });
}
