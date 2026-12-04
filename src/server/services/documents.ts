// Bibliothèque documentaire centrale : chaque document (généré par un module ou importé) est stocké UNE seule fois,
// en privé, et indexé ici avec son classement (nature), son département d'origine, son auteur et la personne concernée.
// Les fichiers ne sont jamais servis directement : uniquement par une route qui vérifie les droits.
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import type { DocumentStatus, DocumentType, Prisma } from "@prisma/client";
import { db, type Tx } from "../db";
import { assertCan, can, ForbiddenError, ValidationError, type Actor } from "../auth/actor";
import { getFile, putFile } from "../storage";
import { nextNumber } from "./sequences";
import { audit } from "./audit";
import { DEFAULT_FOLDER, FOLDERS, folderOf, isSubfolder, subfolder, typeForFolder, UNCLASSIFIED } from "./document-folders";

const PREFIX: Record<DocumentType, string> = {
  LAB_RESULT: "LAB", PRESCRIPTION: "ORD", INVOICE: "FAC", RECEIPT: "REC", APPOINTMENT: "RDV",
  PAYSLIP: "PAIE", REPORT: "RAP", MEDICAL: "MED", ADMINISTRATIVE: "ADM", OTHER: "DOC",
};

/** Permission nécessaire au personnel pour voir un type de document (utilisée par le portail et les anciens écrans). */
export const DOC_PERMISSION: Record<DocumentType, [Parameters<typeof can>[1], "view"]> = {
  LAB_RESULT: ["laboratory", "view"], PRESCRIPTION: ["consultations", "view"], MEDICAL: ["consultations", "view"],
  INVOICE: ["billing", "view"], RECEIPT: ["cash", "view"], APPOINTMENT: ["appointments", "view"],
  PAYSLIP: ["hr", "view"], REPORT: ["reports", "view"], ADMINISTRATIVE: ["documents", "view"], OTHER: ["documents", "view"],
};

export async function documentNumber(type: DocumentType, tx: Tx = db) {
  const y = new Date().getUTCFullYear();
  return `${PREFIX[type]}-${y}-${String(await nextNumber(`DOC-${PREFIX[type]}-${y}`, tx)).padStart(5, "0")}`;
}

// ───────────── Droits par dossier ─────────────
/** Sous-dossiers que la personne peut consulter. Les bulletins de paie restent réservés aux RH. */
export function foldersFor(actor: Actor) {
  return FOLDERS.map((f) => ({ ...f, subfolders: f.subfolders.filter((s) => (s.access ?? f.access).some(([m, a]) => can(actor, m, a))) })).filter((f) => f.subfolders.length > 0);
}
const allowedKeys = (actor: Actor) => foldersFor(actor).flatMap((f) => f.subfolders.map((s) => s.key));
/** La personne voit un document si son dossier lui est ouvert, si elle l'a produit, ou si c'est son propre bulletin. */
function canSee(actor: Actor, d: { folder: string; createdById: string; employeeId: string | null; type: DocumentType }) {
  return allowedKeys(actor).includes(d.folder) || d.createdById === actor.userId || (d.type === "PAYSLIP" && !!d.employeeId && d.employeeId === actor.employeeId);
}
const visibleWhere = (actor: Actor): Prisma.DocumentWhereInput => ({ OR: [{ folder: { in: allowedKeys(actor) } }, { createdById: actor.userId }] });
export const canManageDocuments = (a: Actor) => can(a, "documents", "update");

async function originDepartment(userId: string, tx: Tx) {
  const u = await tx.user.findUnique({ where: { id: userId }, select: { departmentId: true, employee: { select: { departmentId: true } } } });
  return u?.departmentId ?? u?.employee?.departmentId ?? null;
}
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Enregistre un PDF généré et le classe automatiquement selon sa nature (ou le dossier précisé par le module). */
export async function storeDocument(input: {
  type: DocumentType; title: string; pdf: Buffer; number: string; createdById: string; folder?: string; departmentId?: string | null;
  patientId?: string | null; employeeId?: string | null; entityType?: string; entityId?: string; visibleToPatient?: boolean;
}, tx: Tx = db) {
  const folder = input.folder && isSubfolder(input.folder) ? input.folder : DEFAULT_FOLDER[input.type];
  const rel = path.posix.join("documents", input.type.toLowerCase(), `${input.number}-${randomBytes(4).toString("hex")}.pdf`);
  await putFile(rel, input.pdf, "application/pdf");
  const prev = input.entityId ? await tx.document.count({ where: { entityType: input.entityType, entityId: input.entityId, type: input.type } }) : 0;
  return tx.document.create({
    data: {
      number: input.number, type: input.type, title: input.title, storagePath: rel, mimeType: "application/pdf",
      sizeBytes: input.pdf.length, sha256: sha(input.pdf), folder, departmentId: input.departmentId ?? (await originDepartment(input.createdById, tx)),
      patientId: input.patientId ?? null, employeeId: input.employeeId ?? null, entityType: input.entityType, entityId: input.entityId,
      version: prev + 1, visibleToPatient: input.visibleToPatient ?? false, createdById: input.createdById,
    },
  });
}

/** Contrôle d'accès à un fichier : dossier ouvert à la personne, document qu'elle a produit, ou son propre bulletin. */
export async function readDocumentForStaff(actor: Actor, id: string) {
  const d = await db.document.findUnique({ where: { id } });
  if (!d) return null;
  if (!canSee(actor, d) || (d.status === "TRASHED" && !canManageDocuments(actor))) throw new ForbiddenError();
  await audit(actor, { action: "DOCUMENT_VIEW", module: "documents", entityType: "Document", entityId: d.id });
  return { doc: d, data: await getFile(d.storagePath) };
}

export async function readDocumentForPatient(patientId: string, id: string) {
  const d = await db.document.findUnique({ where: { id } });
  if (!d || d.patientId !== patientId || !d.visibleToPatient || d.status === "TRASHED") return null; // jamais le document d'un autre patient
  return { doc: d, data: await getFile(d.storagePath) };
}

// ───────────── Recherche et compteurs ─────────────
export type DocFilter = { q?: string; folder?: string; departmentId?: string; createdById?: string; from?: Date; to?: Date; status?: DocumentStatus; source?: string };

function filterWhere(actor: Actor, f: DocFilter): Prisma.DocumentWhereInput {
  const q = f.q?.trim();
  const status: DocumentStatus = f.status === "TRASHED" && canManageDocuments(actor) ? "TRASHED" : f.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE";
  return {
    AND: [visibleWhere(actor), {
      status,
      ...(f.folder ? (isSubfolder(f.folder) ? { folder: f.folder } : { folder: { startsWith: `${f.folder}.` } }) : {}),
      departmentId: f.departmentId || undefined, createdById: f.createdById || undefined, source: f.source || undefined,
      createdAt: f.from || f.to ? { gte: f.from, lt: f.to } : undefined,
      ...(q ? { OR: [
        { number: { contains: q.toUpperCase() } }, { title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } },
        { originalName: { contains: q, mode: "insensitive" } }, { patient: { searchName: { contains: q.toLowerCase() } } }, { patient: { patientNumber: { contains: q.toUpperCase() } } },
        { employee: { OR: [{ lastName: { contains: q, mode: "insensitive" } }, { firstName: { contains: q, mode: "insensitive" } }, { matricule: { contains: q.toUpperCase() } }] } },
      ] } : {}),
    }],
  };
}

export async function searchDocuments(actor: Actor, f: DocFilter, take = 100) {
  return db.document.findMany({
    where: filterWhere(actor, f), orderBy: { createdAt: "desc" }, take,
    include: { patient: { select: { id: true, firstName: true, lastName: true, postName: true, patientNumber: true } }, employee: { select: { id: true, firstName: true, lastName: true } }, department: { select: { name: true } } },
  });
}
export const countDocuments = (actor: Actor, f: DocFilter) => db.document.count({ where: filterWhere(actor, f) });

/** Nombre de documents actifs par sous-dossier (pour l'arborescence). */
export async function folderCounts(actor: Actor, f: Omit<DocFilter, "folder" | "q"> = {}) {
  const g = await db.document.groupBy({ by: ["folder"], where: filterWhere(actor, f), _count: { _all: true } });
  return Object.fromEntries(g.map((x) => [x.folder, x._count._all])) as Record<string, number>;
}

export async function getDocument(actor: Actor, id: string) {
  const d = await db.document.findUnique({ where: { id }, include: { patient: true, employee: true, department: true, payslip: { select: { id: true } } } });
  if (!d) throw new ValidationError("Document introuvable.");
  if (!canSee(actor, d) || (d.status === "TRASHED" && !canManageDocuments(actor))) throw new ForbiddenError();
  const [author, editor, history] = await Promise.all([
    db.user.findUnique({ where: { id: d.createdById }, select: { username: true, employee: { select: { firstName: true, lastName: true } } } }),
    d.updatedById ? db.user.findUnique({ where: { id: d.updatedById }, select: { username: true, employee: { select: { firstName: true, lastName: true } } } }) : null,
    db.auditLog.findMany({ where: { entityType: "Document", entityId: d.id }, orderBy: { id: "desc" }, take: 30, include: { user: { select: { username: true, employee: { select: { firstName: true, lastName: true } } } } } }),
  ]);
  return { doc: d, author, editor, history };
}

/** Auteurs ayant produit des documents visibles (filtre « Utilisateur »). */
export async function documentAuthors(actor: Actor) {
  const ids = await db.document.findMany({ where: visibleWhere(actor), distinct: ["createdById"], select: { createdById: true } });
  return db.user.findMany({ where: { id: { in: ids.map((x) => x.createdById) } }, orderBy: { username: "asc" }, select: { id: true, username: true, employee: { select: { firstName: true, lastName: true } } } });
}

// ───────────── Import manuel ─────────────
export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
const FORMATS: { mime: string; ext: string; label: string; test: (b: Buffer, name: string) => boolean }[] = [
  { mime: "application/pdf", ext: "pdf", label: "PDF", test: (b) => b.subarray(0, 5).toString() === "%PDF-" },
  { mime: "image/jpeg", ext: "jpg", label: "Image JPEG", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", label: "Image PNG", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: "webp", label: "Image WebP", test: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
  { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx", label: "Word", test: (b, n) => b.subarray(0, 4).toString("hex") === "504b0304" && /\.docx$/i.test(n) },
  { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx", label: "Excel", test: (b, n) => b.subarray(0, 4).toString("hex") === "504b0304" && /\.xlsx$/i.test(n) },
];
/** Reconnaît le format par le contenu réel du fichier (et non par la seule extension). */
export function detectFormat(data: Buffer, name: string) { return FORMATS.find((f) => f.test(data, name)) ?? null; }
export const FORMAT_LABEL = (mime: string) => FORMATS.find((f) => f.mime === mime)?.label ?? "Fichier";
export const ACCEPTED_FORMATS = FORMATS.map((f) => `.${f.ext}`).join(",");

export async function importDocument(actor: Actor, input: {
  data: Buffer; fileName: string; title?: string; folder?: string; description?: string; departmentId?: string | null;
  patientId?: string | null; employeeId?: string | null; allowDuplicate?: boolean; entityType?: string; entityId?: string;
}, opts: { trusted?: boolean } = {}) {
  // trusted : pièce déposée par un autre module qui a déjà vérifié ses propres droits (ex. justificatif de dépense).
  if (!opts.trusted) assertCan(actor, "documents", "create");
  if (!input.data.length) throw new ValidationError("Le fichier est vide.", "fichier");
  if (input.data.length > MAX_IMPORT_BYTES) throw new ValidationError("Le fichier dépasse 15 Mo.", "fichier");
  const fmt = detectFormat(input.data, input.fileName);
  if (!fmt) throw new ValidationError("Format non reconnu. Formats acceptés : PDF, JPEG, PNG, WebP, Word (.docx), Excel (.xlsx).", "fichier");
  const folder = input.folder && isSubfolder(input.folder) ? input.folder : UNCLASSIFIED;
  if (!opts.trusted && !allowedKeys(actor).includes(folder)) throw new ForbiddenError("Vous ne pouvez pas déposer de document dans ce dossier.");
  const hash = sha(input.data);
  const dup = await db.document.findFirst({ where: { sha256: hash, status: { not: "TRASHED" } }, select: { id: true, number: true, title: true } });
  if (dup && !input.allowDuplicate) throw new ValidationError(`Ce fichier existe déjà : ${dup.number} — ${dup.title}.`, "doublon");
  const type = typeForFolder(folder);
  const number = await documentNumber(type);
  const rel = path.posix.join("documents", "importes", `${number}-${randomBytes(4).toString("hex")}.${fmt.ext}`);
  await putFile(rel, input.data, fmt.mime);
  const title = (input.title?.trim() || input.fileName.replace(/\.[^.]+$/, "")).slice(0, 200);
  const d = await db.document.create({ data: {
    number, type, title, storagePath: rel, mimeType: fmt.mime, sizeBytes: input.data.length, sha256: hash, folder, source: "imported",
    originalName: input.fileName.slice(0, 200), description: input.description?.trim() || null,
    departmentId: input.departmentId || (await originDepartment(actor.userId, db)), patientId: input.patientId || null, employeeId: input.employeeId || null,
    entityType: input.entityType, entityId: input.entityId, createdById: actor.userId,
  } });
  await audit(actor, { action: "DOCUMENT_IMPORT", module: "documents", entityType: "Document", entityId: d.id, details: { folder, format: fmt.label, duplicateOf: dup?.number ?? null } });
  return d;
}

// ───────────── Gestion (métadonnées, déplacement, archivage, corbeille) ─────────────
async function managed(actor: Actor, id: string, action: "update" | "delete" = "update") {
  assertCan(actor, "documents", action);
  const d = await db.document.findUnique({ where: { id } });
  if (!d) throw new ValidationError("Document introuvable.");
  if (!canSee(actor, d)) throw new ForbiddenError();
  return d;
}

export async function updateDocumentMeta(actor: Actor, id: string, input: { title: string; description?: string; folder: string; departmentId?: string | null }) {
  const d = await managed(actor, id);
  const title = input.title.trim();
  if (title.length < 2) throw new ValidationError("Indiquez un titre.", "title");
  if (!isSubfolder(input.folder)) throw new ValidationError("Choisissez une catégorie.", "folder");
  if (!allowedKeys(actor).includes(input.folder)) throw new ForbiddenError("Vous ne pouvez pas classer un document dans ce dossier.");
  if (d.type === "PAYSLIP" && input.folder !== "rh.bulletins") throw new ValidationError("Un bulletin de paie reste dans « Bulletins de paie » (confidentiel).", "folder");
  const data = { title: title.slice(0, 200), description: input.description?.trim() || null, folder: input.folder, departmentId: input.departmentId || null, updatedById: actor.userId };
  await db.document.update({ where: { id }, data });
  const changes = Object.fromEntries((["title", "description", "folder", "departmentId"] as const).filter((k) => d[k] !== data[k]).map((k) => [k, { avant: d[k], après: data[k] }]));
  await audit(actor, { action: d.folder !== data.folder ? "DOCUMENT_MOVE" : "DOCUMENT_UPDATE", module: "documents", entityType: "Document", entityId: id, details: changes });
}

export async function setDocumentStatus(actor: Actor, id: string, status: DocumentStatus) {
  // Corbeille : seulement pour un document IMPORTÉ, avec le droit « Supprimer ». Les documents officiels générés
  // (reçus, factures, ordonnances, résultats…) se conservent : ils peuvent être archivés, jamais effacés.
  const d = await managed(actor, id, status === "TRASHED" ? "delete" : "update");
  if (status === "TRASHED" && d.source !== "imported") throw new ValidationError("Un document officiel produit par CMDI Pro ne peut pas être supprimé : archivez-le.", "status");
  if (d.status === "TRASHED" && !can(actor, "documents", "delete")) throw new ForbiddenError();
  await db.document.update({ where: { id }, data: { status, archivedAt: status === "ARCHIVED" ? new Date() : null, updatedById: actor.userId } });
  const action = status === "ARCHIVED" ? "DOCUMENT_ARCHIVE" : status === "TRASHED" ? "DOCUMENT_TRASH" : "DOCUMENT_RESTORE";
  await audit(actor, { action, module: "documents", entityType: "Document", entityId: id, details: { avant: d.status, après: status } });
}

export const folderLabel = (key: string) => {
  const s = subfolder(key), f = folderOf(key);
  return s && f ? `${f.label} › ${s.label}` : key;
};
