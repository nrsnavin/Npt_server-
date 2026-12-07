/**
 * Where the conversation with the buyer stands, in marketing's own words — the "Current
 * Marketing Status" on every enquiry.
 *
 * THE LIST TO EDIT. Order matters: it is the order the dropdown shows, and the automation only
 * ever moves an enquiry *forward* along it.
 *
 * Separate from the enquiry's sales `status` (new → … → won / lost), which drives the sample,
 * quotation and order automation. The two are tied in three ways:
 *
 *   - `salesMove`: choosing this marketing status also moves the sales status there, which is
 *     what raises the sample request or opens the quotation. Only forward, never back.
 *   - `FROM_SALES_STATUS`: when the sales status moves (by hand or by automation — a sample
 *     dispatched, a quote sent, an order booked), the marketing status follows if that is
 *     forward of where it is.
 *   - the same table answers for an enquiry that has never had a marketing status set.
 */
export const MARKETING_STATUSES = [
  { key: 'enquiry_received', label: 'Enquiry received' },
  { key: 'photos_to_send', label: 'Photos to send' },
  { key: 'photos_sent', label: 'Photos sent' },
  { key: 'model_selection_requested', label: 'Model selection requested' },
  { key: 'sample_requested', label: 'Sample requested', salesMove: 'sample_required' },
  { key: 'sample_sent', label: 'Sample sent' },
  { key: 'quotation_preparing', label: 'Quotation preparing', salesMove: 'pricing_required' },
  { key: 'quotation_sent', label: 'Quotation sent' },
  { key: 'pricing_discussion', label: 'Pricing discussion' },
  { key: 'price_approved', label: 'Price approved' },
  { key: 'po_awaiting', label: 'PO awaiting' },
  { key: 'po_received', label: 'PO received' },
  { key: 'sales_order_sent', label: 'Sales order sent' },
  /* The SO prepared, Production not confirmed yet — waiting on marketing or Admin to move it on. */
  { key: 'production_hold', label: 'Production Holded Orders' },
  /* With the plant — followed from the department asked (`FROM_STAGE`), or chosen by hand. */
  { key: 'production', label: 'Production' },
  { key: 'mould', label: 'Mould' },
  { key: 'assembling', label: 'Assembling' },
  { key: 'qc', label: 'QC' },
  { key: 'dispatch', label: 'Dispatch' },
  /* Part of the order gone — a model sent on its own under a dispatch plan of each model as it is ready. */
  { key: 'part_sent', label: 'Part sent' },
  { key: 'lr_copy', label: 'LR Copy' },
  /* The LR uploaded and on its way to the buyer [handoffs `whenResult`]; closed by hand once every lorry has gone. */
  { key: 'lr_sent', label: 'LR Sent' },
  /* The goods gone and the buyer's money still to come — chosen by hand, it offers Payment Collection's task [STATUS_TASK]. */
  { key: 'payment_pending', label: 'Payment pending' },
  { key: 'task_closed', label: 'Task Closed' },
];

export const MARKETING_STATUS_KEYS = MARKETING_STATUSES.map((entry) => entry.key);

export const marketingStatusLabel = (key) =>
  MARKETING_STATUSES.find((entry) => entry.key === key)?.label || key;

export const marketingRank = (key) => MARKETING_STATUS_KEYS.indexOf(key);

/** What a sales status means in marketing's words. `hold` says nothing, so it is absent. */
export const FROM_SALES_STATUS = {
  new: 'enquiry_received',
  requirement_clarification: 'enquiry_received',
  sample_required: 'sample_requested',
  sample_feedback_pending: 'sample_sent',
  pricing_required: 'quotation_preparing',
  quote_submitted: 'quotation_sent',
  negotiation: 'pricing_discussion',
  customer_decision_pending: 'pricing_discussion',
  po_expected: 'po_awaiting',
  won: 'po_received',
  lost: 'task_closed',
};

/**
 * The department task raised, in marketing's words [services/handoff.service `moveStage`]. The
 * sales ones only ever move the marketing status forward, as the sales status does. The plant's
 * six follow whichever task was raised last, in any order — a mould raised during production
 * reads Mould — but never pull an enquiry back out of Task Closed or into the sales ones.
 */
export const FROM_TASK = {
  sample_request: 'sample_requested',
  create_quotation: 'quotation_preparing',
  price_negotiation: 'pricing_discussion',
  po_so: 'po_received',
  ask_edd: 'production',
  mould_issue: 'mould',
  ask_assembling_edd: 'assembling',
  ask_printing: 'assembling',
  quality_check: 'qc',
  quality_issue: 'qc',
  invoice_dispatch: 'dispatch',
  lr_copy: 'lr_copy',
};
export const PLANT_STATUSES = ['production', 'mould', 'assembling', 'qc', 'dispatch', 'part_sent', 'lr_copy', 'lr_sent'];

/**
 * Where the enquiry stands, by marketing's word, so the list's three columns never disagree:
 * the stage each of the order's statuses means, and from PO received on, the sales status is Won.
 */
export const STAGE_FOR_MARKETING = {
  po_received: 'po_so',
  sales_order_sent: 'po_so',
  production_hold: 'production_hold',
  production: 'production_edd',
  mould: 'mould',
  assembling: 'assembling',
  qc: 'quality',
  dispatch: 'invoice_dispatch',
  part_sent: 'invoice_dispatch',
  lr_copy: 'lr_copy',
  lr_sent: 'lr_copy',
};
export const meansWon = (key) => key !== 'task_closed' && marketingRank(key) >= marketingRank('po_received');

/** The marketing status a task raised moves the enquiry to, or null when it stays. */
export function followTask(kind, current) {
  const follows = FROM_TASK[kind];
  if (!follows || follows === current) return null;
  if (marketingRank(follows) > marketingRank(current)) return follows;
  /* Back and forth inside the plant's six, by whichever department was asked last. */
  if (PLANT_STATUSES.includes(follows) && PLANT_STATUSES.includes(current)) return follows;
  return null;
}

/** The sales statuses that read as one of these marketing statuses, for a list filter. */
export const salesStatusesFor = (keys) =>
  Object.entries(FROM_SALES_STATUS).filter(([, key]) => keys.includes(key)).map(([status]) => status);

/** The enquiry's marketing status: the one set, or what its sales status says. */
export const marketingStatusOf = (enquiry) =>
  enquiry?.marketingStatus || FROM_SALES_STATUS[enquiry?.status] || 'enquiry_received';

/**
 * The department task a status picked by hand offers to raise [web: MarketingStatusSelect asks
 * "Raise a task for …?"; pipeline.controller `setEnquiryMarketingStatus` says which]. The person
 * then fills that task's own form — or only changes the status. Task Closed offers the close-out.
 */
export const STATUS_TASK = {
  sample_requested: 'sample_request',
  quotation_preparing: 'create_quotation',
  pricing_discussion: 'price_negotiation',
  po_received: 'po_so',
  sales_order_sent: 'po_so',
  production: 'ask_edd',
  mould: 'mould_issue',
  assembling: 'ask_assembling_edd',
  qc: 'quality_check',
  dispatch: 'invoice_dispatch',
  payment_pending: 'team_payment_followup',
  lr_copy: 'lr_copy',
  task_closed: 'task_closed',
};
