import { z } from "zod";
import { apiFetch } from "./api-client.js";
import type { ToolDef } from "./tools.js";

// Tools for editing legal documents (privacy policy + terms) section by section
// or as a whole. Inputs are strict: an unknown argument is an error, never
// dropped. The server applies the same rule to everything it receives.

const legalPath = (app: string, rest: string) =>
  `/api/v1/apps/${encodeURIComponent(app)}/flows/legal/${rest}`;

const appIdOrSlug = z.string().min(1);
const doc = z.enum(["privacy", "terms"]);
const expectedRevision = z
  .string()
  .min(1)
  .describe("The draft `revision` you last read. If the draft changed since, the call fails with 409 and nothing is saved: read again and re-apply.");

const MARKDOWN =
  "Supported Markdown: paragraphs, ### headings, bullet and numbered lists (nested), **bold**, *italic*, `code`, > quotes, --- rules, [links](https://…). HTML, tables, images, code blocks and footnotes are rejected with the line number.";

const getInput = z.strictObject({
  appIdOrSlug,
  doc,
  state: z.enum(["draft", "published"]).optional().describe("Default: draft."),
  version: z.number().int().positive().optional().describe("Read this published version instead (see list_legal_versions)."),
});
export const getLegalDocument: ToolDef<typeof getInput> = {
  name: "get_legal_document",
  description:
    "Read a complete privacy policy or terms document: `markdown` is exactly what the page shows, and `sections` lists every section separately with its id, source (generated / overridden / custom / document), content, and for overridden sections the generated original. Drafts also return `revision` (needed for edits) and `availableTopics` (optional generated sections not in use).",
  inputSchema: getInput,
  handler: ({ appIdOrSlug: app, ...q }, cfg) => {
    const params = new URLSearchParams({ doc: q.doc, state: q.state ?? "draft" });
    if (q.version) params.set("version", String(q.version));
    return apiFetch(cfg, "GET", legalPath(app, `document?${params}`));
  },
};

const operations = z.preprocess(
  (v) => {
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  },
  z.array(z.record(z.string(), z.unknown())).min(1),
);
const editInput = z.strictObject({ appIdOrSlug, doc, expectedRevision, operations });
export const editLegalDocument: ToolDef<typeof editInput> = {
  name: "edit_legal_document",
  description: [
    "Edit the DRAFT of one legal document. Operations run in order and are all-or-nothing. Never changes the public page. Returns the new revision, the resulting sections and consistency `issues`.",
    "",
    "Section edits need Advanced mode; put {op:'set_mode',mode:'advanced'} first if get_legal_document says 'guided'.",
    "  { op:'set_mode', mode:'guided'|'advanced'|'custom' }            // each mode's content is kept when switching",
    "  { op:'add_section', heading, content, id?, before?|after?|index? }",
    "  { op:'update_section', id, heading?, content?, hidden? }        // on a generated section this overrides its wording",
    "  { op:'reset_section', id }                                      // back to the generated wording",
    "  { op:'remove_section', id }                                     // custom sections; hide generated ones instead",
    "  { op:'move_section', id, before?|after?|index? }",
    "  { op:'reorder_sections', ids:[every section id] }",
    "  { op:'set_title', title }                                       // null = default",
    "  { op:'set_topic', topic, enabled, option?, items?, details? }   // optional generated sections; needs generator 2",
    "  { op:'set_generator', generator:2, productName? }               // switch to the updated wording (affects both documents)",
    "",
    MARKDOWN,
    "Not legal advice.",
  ].join("\n"),
  inputSchema: editInput,
  handler: ({ appIdOrSlug: app, ...body }, cfg) => apiFetch(cfg, "PATCH", legalPath(app, "document"), body),
};

const customInput = z.strictObject({ appIdOrSlug, doc, expectedRevision, markdown: z.string().min(1) });
export const setCustomLegalDocument: ToolDef<typeof customInput> = {
  name: "set_custom_legal_document",
  description: `Replace the DRAFT of one legal document with a complete Markdown document of your own and switch it to Custom mode. A first line '# Title' sets the page title; each '## Heading' starts a section. Generated and Advanced content is kept and comes back if the mode is switched. Leave out the effective date: publishing sets and shows it. ${MARKDOWN}`,
  inputSchema: customInput,
  handler: ({ appIdOrSlug: app, markdown, ...rest }, cfg) =>
    apiFetch(cfg, "PATCH", legalPath(app, "document"), { ...rest, operations: [{ op: "set_custom_document", content: markdown }] }),
};

const validateInput = z.strictObject({
  appIdOrSlug,
  config: z.record(z.string(), z.unknown()).optional().describe("Check this full config without saving it. Omit to check the saved draft."),
});
export const validateLegalDraft: ToolDef<typeof validateInput> = {
  name: "validate_legal_draft",
  description:
    "Check a legal draft. `errors` are unsupported fields or formatting; `issues` are statements that may contradict each other (e.g. “no data collected” next to retained identifiers), each with evidence and a suggested correction. Automated hints: they can miss problems or be wrong, and are not legal advice or a compliance check.",
  inputSchema: validateInput,
  handler: ({ appIdOrSlug: app, config }, cfg) => apiFetch(cfg, "POST", legalPath(app, "validate"), config ? { config } : {}),
};

const appOnly = z.strictObject({ appIdOrSlug });
export const previewLegalDraft: ToolDef<typeof appOnly> = {
  name: "preview_legal_draft",
  description:
    "Get private links to the draft privacy policy and terms, rendered by the same page the public URLs use. Valid for 24 hours; anyone with a link can read the draft. Share them with the owner for approval before publishing.",
  inputSchema: appOnly,
  handler: ({ appIdOrSlug: app }, cfg) => apiFetch(cfg, "POST", legalPath(app, "preview")),
};

const compareInput = z.strictObject({
  appIdOrSlug,
  against: z.number().int().positive().optional().describe("A published version number. Default: the live version."),
});
export const compareLegalDraft: ToolDef<typeof compareInput> = {
  name: "compare_legal_draft",
  description: "Show what publishing the draft would change: sections added, removed, changed (before/after text) and moved, for both documents.",
  inputSchema: compareInput,
  handler: ({ appIdOrSlug: app, against }, cfg) => apiFetch(cfg, "GET", legalPath(app, `diff${against ? `?against=${against}` : ""}`)),
};

export const listLegalVersions: ToolDef<typeof appOnly> = {
  name: "list_legal_versions",
  description: "List every published version of an app's legal documents with its effective date and permanent URLs. Read one with get_legal_document { version }.",
  inputSchema: appOnly,
  handler: ({ appIdOrSlug: app }, cfg) => apiFetch(cfg, "GET", legalPath(app, "versions")),
};

const restoreInput = z.strictObject({
  appIdOrSlug,
  version: z.number().int().positive(),
  expectedRevision,
  discardDraftChanges: z.boolean().optional().describe("Required (true) when the draft has unpublished changes, which restoring replaces."),
});
export const restoreLegalVersion: ToolDef<typeof restoreInput> = {
  name: "restore_legal_version",
  description: "Copy an earlier published version (both documents) into the DRAFT. The public page doesn't change until the draft is published, as a new version with a new date.",
  inputSchema: restoreInput,
  handler: ({ appIdOrSlug: app, ...body }, cfg) => apiFetch(cfg, "POST", legalPath(app, "restore"), body),
};

export const LEGAL_TOOLS = [
  getLegalDocument,
  editLegalDocument,
  setCustomLegalDocument,
  validateLegalDraft,
  previewLegalDraft,
  compareLegalDraft,
  listLegalVersions,
  restoreLegalVersion,
] as const;
