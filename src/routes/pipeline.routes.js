import { dashboardFollowUps, dashboardOverview, dashboardParties, dashboardTasks } from '../controllers/overview.controller.js';
import { customerFollowUp, customerFollowUpHistory } from '../controllers/customerFollowUp.controller.js';
import { customerPanel, delegateCustomerTo } from '../controllers/customerPanel.controller.js';
import { Router } from 'express';
import { customerImportTemplate, customerRoutes, importCustomers } from '../controllers/customerImport.controller.js';
import { enquiryTimeline, listEnquiryMessages, sendEnquiryMessage, listEnquiryDocuments, listEnquiryPapers, enquiryPaperFile } from '../controllers/enquiryMessage.controller.js';
import {
  listBuyerCards, draftModels, draftSuggestions, getBuyerCard, buyerCardImage, enquirySource, enquirySourceImage, uploadBuyerCard, confirmBuyerCard, discardBuyerCard,
} from '../controllers/buyerCard.controller.js';
import { clearSite, pinSite } from '../controllers/customerSite.controller.js';
import {
  listCustomers, getCustomer, getCustomerMap, createCustomer, updateCustomer, checkDuplicateCustomer,
  marketingRoster,
  enquiryOwners,
  customerOwners,
  listEnquiries, enquiryNeighbours, getEnquiry, enquiryDeletionPreview, deleteEnquiryHandler, enquiryClosePreviewHandler, enquiryCloseOutcomes, closeEnquiryOut, createEnquiry, createEnquiryGroup, updateEnquiry,
  setEnquiryStatus, applyEnquiryAction, listEnquiryActions,
  logEnquiryActivity, setEnquiryMarketingStatus, checkEnquiry, setEnquiryEdd, setEnquiryModelEdds, setEnquiryDispatchPlan, listEnquiryActivities, enquiryActivityTypes, delegateEnquiryTo, listDelegationTargets, promoteToMould, enquiryPipeline,
  enquiryBoard,
  exportCustomers,
  exportEnquiries,
  bulkReassign,
  convertEnquiryToCustomer,
} from '../controllers/pipeline.controller.js';
import {
  listMoulds, getMould, createMould, updateMould, exportMoulds, setMouldPhoto, deleteMould,
} from '../controllers/mould.controller.js';
import {
  listMaterials, getMaterial, createMaterial, updateMaterial, exportMaterials, materialPricings,
  listMaterialColours, bulkMaterialRates,
} from '../controllers/material.controller.js';
import {
  listComponents, getComponent, createComponent, updateComponent, exportComponents,
  componentPricings,
} from '../controllers/component.controller.js';
import { marketingDashboard } from '../controllers/marketingDashboard.controller.js';
import { addDocument, listDocuments, removeDocument } from '../controllers/document.controller.js';
import { singleDocument, singleImage, singlePdf, singleSheet } from '../middleware/upload.js';
import { adminOnly, authenticate, requireAnyModule, requireModule } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  customerSchema, customerUpdateSchema,
  buyerCardConfirmSchema,
  enquirySchema, enquiryUpdateSchema, enquiryGroupSchema, enquiryStatusSchema, enquiryActionSchema, enquiryActivitySchema, enquiryDelegateSchema, enquiryMessageSchema, enquiryMarketingStatusSchema, enquiryCheckSchema, enquiryEddSchema, enquiryModelEddSchema, enquiryDispatchPlanSchema,
  bulkReassignSchema,
  enquiryConvertSchema,
  customerFollowUpSchema,
  enquiryCloseOutSchema,
} from '../validators/pipeline.schemas.js';
import { mouldSchema, mouldUpdateSchema, promoteMouldSchema } from '../validators/mould.schemas.js';
import { materialBulkRatesSchema, materialSchema, materialUpdateSchema } from '../validators/material.schemas.js';
import { tradedItemSchema, tradedItemUpdateSchema } from '../validators/tradedItem.schemas.js';
import {
  createTradedItem, exportTradedItems, getTradedItem, importTradedItems, listTradedItems,
  tradedItemQuotations, tradedTemplate, updateTradedItem, setTradedItemPhoto, deleteTradedItem,
} from '../controllers/tradedItem.controller.js';
import { componentSchema, componentUpdateSchema } from '../validators/component.schemas.js';
import { customerTimeline } from '../controllers/timeline.controller.js';
import {
  attachTaskPdf, departmentDashboardFor, soDeskFor, departmentsOverview, enquiryTaskPrefill, handoffCatalogue, listEnquiryHandoffs,
  sendEnquiryHandoff,
} from '../controllers/handoff.controller.js';
import { handoffSchema } from '../validators/handoff.schemas.js';
import { setCustomerCredit } from '../controllers/payment.controller.js';
import { creditSchema } from '../validators/payment.schemas.js';

const router = Router();

router.use(authenticate);

/*
 * Module access decides whether you may use these at all; record ownership decides whose
 * records you see, and is applied inside the controllers because it varies by department
 * — see services/ownership.service.js.
 */

/*
 * Moulds — the model master [§28].
 *
 * There is no separate product catalogue behind this any more: the tool is the model, and the
 * code, size, category, hook and minimum that used to sit in a second register sit on the
 * record for the steel that determines them.
 *
 * The grant stays production's. Everyone downstream reads it; only the plant writes it, because
 * the numbers on it are measured on the shop floor rather than agreed with a buyer.
 *
 * The export is above `/:id` so the literal segment wins, and on the read grant, because an
 * export is a read.
 */
router.get('/moulds/export', requireModule('moulds'), exportMoulds);
router.get('/moulds', requireModule('moulds'), listMoulds);
router.post('/moulds', requireModule('moulds', 'write'), validate(mouldSchema), createMould);
router.get('/moulds/:id', requireModule('moulds'), getMould);
router.patch('/moulds/:id', requireModule('moulds', 'write'), validate(mouldUpdateSchema), updateMould);
/* The part the tool makes. A register of numbers is hard to recognise a mould in. */
router.put('/moulds/:id/photo', requireModule('moulds', 'write'), singleImage('photo'), setMouldPhoto);
/* Admin only, and refused while anything uses the mould — retire it instead [deleteMould]. */
router.delete('/moulds/:id', requireModule('moulds', 'write'), adminOnly, deleteMould);

/*
 * Materials. The resin register the costing reads its rate and grammage basis from — the
 * plant's to keep, like the moulds, and everyone else's to read.
 */
router.get('/materials/export', requireModule('materials'), exportMaterials);
/* Above `/:id` so the literal segment wins. The colours the register holds, for the pickers
   that need a consistent list without a colour master behind it — see the controller. */
router.get('/materials/colours', requireModule('materials'), listMaterialColours);
router.get('/materials', requireModule('materials'), listMaterials);
router.post('/materials', requireModule('materials', 'write'), validate(materialSchema), createMaterial);
/* The supplier's revised list: several rates in one save. Above `/:id`. */
router.post('/materials/bulk-rates', requireModule('materials', 'write'), validate(materialBulkRatesSchema), bulkMaterialRates);
router.get('/materials/:id', requireModule('materials'), getMaterial);
router.get('/materials/:id/pricings', requireModule('materials'), materialPricings);
router.patch('/materials/:id', requireModule('materials', 'write'), validate(materialUpdateSchema), updateMaterial);

/*
 * The trading master: bought-in items and their inward price. Read by anyone who works with
 * the registers or quotes; kept, and priced, by the Quotation department and Admin — the
 * controller checks that, because the price is cost [services/pricingVisibility.js].
 */
const tradingRead = requireAnyModule(['materials', 'read'], ['pricing', 'read']);
router.get('/traded-items/export', tradingRead, exportTradedItems);
router.get('/traded-items/template', tradingRead, tradedTemplate);
router.post('/traded-items/import', tradingRead, singleSheet('file'), importTradedItems);
router.get('/traded-items', tradingRead, listTradedItems);
router.post('/traded-items', tradingRead, validate(tradedItemSchema), createTradedItem);
router.get('/traded-items/:id', tradingRead, getTradedItem);
router.get('/traded-items/:id/quotations', tradingRead, tradedItemQuotations);
router.patch('/traded-items/:id', tradingRead, validate(tradedItemUpdateSchema), updateTradedItem);
router.put('/traded-items/:id/photo', tradingRead, singleImage('photo'), setTradedItemPhoto);
router.delete('/traded-items/:id', tradingRead, adminOnly, deleteTradedItem);

/*
 * Hooks, clips and printing — three registers over one collection, told apart by `kind`.
 *
 * One set of routes rather than three near-identical ones: the rule is the same, the shape is
 * the same, and only the label differs. `kind` is required on every read, so a list can never
 * quietly hand the clip picker a page of hooks.
 */
router.get('/components/export', requireModule('materials'), exportComponents);
router.get('/components', requireModule('materials'), listComponents);
router.post('/components', requireModule('materials', 'write'), validate(componentSchema), createComponent);
router.get('/components/:id', requireModule('materials'), getComponent);
router.get('/components/:id/pricings', requireModule('materials'), componentPricings);
router.patch('/components/:id', requireModule('materials', 'write'), validate(componentUpdateSchema), updateComponent);

// Customers
router.get('/customers/export', requireModule('customers'), exportCustomers);
/* Customers from Excel: the template, and the upload (preview, then import) [customerImport.service]. */
router.get('/customers/import/template', requireModule('customers'), customerImportTemplate);
/* The delivery routes, for the customer form's drop-down — readable without the Dispatch module. */
router.get('/customers/delivery-routes', requireModule('customers'), customerRoutes);
router.post('/customers/import', requireModule('customers', 'write'), singleSheet('file'), importCustomers);
router.get('/customers/check-duplicate', requireModule('customers'), checkDuplicateCustomer);
/*
 * Who a new customer may be given to. Above `/customers/:id` so the literal segment wins, and
 * on the read grant: it is a list of names, and anybody who can open the form needs it.
 */
router.get('/customers/team', requireModule('customers'), marketingRoster);
router.get('/customers/owners', requireModule('customers'), customerOwners);
router.get('/customers', requireModule('customers'), listCustomers);
router.post('/customers', requireModule('customers', 'write'), validate(customerSchema), createCustomer);
/* The map view's own request — see `getCustomerMap` for why it is not part of the detail. */
router.get('/customers/:id/map', requireModule('customers'), getCustomerMap);
/* The buyer's whole history on one scroll, paged by date. */
router.get('/customers/:id/timeline', requireModule('customers'), customerTimeline);
router.get('/customers/:id', requireModule('customers'), getCustomer);
router.patch('/customers/:id', requireModule('customers', 'write'), validate(customerUpdateSchema), updateCustomer);
/* The buyer's gate, pinned from a location somebody shared in a thread — never typed. */
router.post('/customers/:id/site', requireModule('customers', 'write'), pinSite);
router.delete('/customers/:id/site', requireModule('customers', 'write'), clearSite);
/* Admin's word on the buyer's credit — Watch or Hold by hand, with the reason, or cleared. */
// The relationship's own follow-up: set from the customer list, logged and closed from Today's actions.
/* The side panel off a party master row: the buyer, their open work, and handing them on. */
router.get('/customers/:id/panel', requireModule('customers'), customerPanel);
router.post('/customers/:id/delegate', requireModule('customers', 'write'), validate(enquiryDelegateSchema), delegateCustomerTo);
router.get('/customers/:id/follow-up', requireModule('customers'), customerFollowUpHistory);
router.post('/customers/:id/follow-up', requireModule('customers', 'write'), validate(customerFollowUpSchema), customerFollowUp);
router.post('/customers/:id/credit', requireModule('customers', 'write'), validate(creditSchema), setCustomerCredit);

/*
 * Cards to confirm: photos of new buyers, read by the model, made a customer and its first
 * enquiry only by a person [BuyerCard.js]. Confirming writes both, so it needs write on both.
 */
router.get('/buyer-cards', requireModule('customers'), listBuyerCards);
router.post('/buyer-cards', requireModule('customers', 'write'), singleImage('image'), uploadBuyerCard);
router.get('/buyer-cards/models', requireModule('customers'), draftModels);
router.get('/buyer-cards/suggestions', requireModule('customers'), draftSuggestions);
router.get('/buyer-cards/:id', requireModule('customers'), getBuyerCard);
router.get('/buyer-cards/:id/image', requireModule('customers'), buyerCardImage);
router.post(
  '/buyer-cards/:id/confirm',
  requireModule('customers', 'write'),
  requireModule('enquiries', 'write'),
  validate(buyerCardConfirmSchema),
  confirmBuyerCard
);
router.post('/buyer-cards/:id/discard', requireModule('customers', 'write'), discardBuyerCard);

/*
 * Department tasks about an enquiry. No module check here: a department asked about an enquiry
 * may pass it on without the enquiry module, and the service decides who may (`mayHandOff`).
 */
router.get('/handoffs', handoffCatalogue);
router.get('/enquiries/:id/handoffs', listEnquiryHandoffs);
router.post('/enquiries/:id/handoffs', validate(handoffSchema), sendEnquiryHandoff);
router.get('/enquiries/:id/handoffs/prefill', enquiryTaskPrefill);
router.post('/enquiries/:id/handoffs/:taskId/attachment', singlePdf('file'), attachTaskPdf);
/* Department dashboards: Admin's overview of all ten, and each department's own. */
router.get('/departments/overview', departmentsOverview);
router.get('/departments/:key/dashboard', departmentDashboardFor);
/* The SO team's desk: readiness, size, buyer, duplicates, clarifications, what the week booked. */
router.get('/departments/order_confirmation/so-desk', soDeskFor);

// Enquiries
router.get('/enquiries/export', requireModule('enquiries'), exportEnquiries);
/*
 * Moving a batch to another owner. One route rather than four, because the rule and the
 * audit trail are identical and only the collection differs.
 */
router.post(
  '/bulk/:collection/reassign',
  requireModule('users', 'write'),
  validate(bulkReassignSchema),
  bulkReassign
);

/*
 * Documents on the records that have them [§27]. One set of routes rather than a pair per
 * collection: the rule is the record's own access, and only the collection differs.
 */
router.get('/:collection/:id/documents', authenticate, listDocuments);
router.post('/:collection/:id/documents', authenticate, singleDocument('file'), addDocument);
router.delete('/:collection/:id/documents/:documentId', authenticate, adminOnly, removeDocument);

router.get('/enquiries/pipeline', requireModule('enquiries'), enquiryPipeline);
// The funnel as columns you can work in, rather than a strip of counts you can only read.
router.get('/enquiries/board', requireModule('enquiries'), enquiryBoard);
// Who holds enquiries, for the owner filter. Scoped, so it offers a marketing person only
// themselves — which is what keeps the filter safe to put on everybody's screen.
router.get('/enquiries/owners', requireModule('enquiries'), enquiryOwners);
// Marketing's own dashboard [§21]. On the enquiries grant, since that is the module it is
// mostly built from; ownership then decides whose figures it shows.
router.get('/dashboard/marketing', requireModule('enquiries'), marketingDashboard);
/* The overview dashboard — Admin's company-wide, a marketing person's own [services/overview.service.js]. */
router.get('/dashboard/overview', requireModule('enquiries'), dashboardOverview);
router.get('/dashboard/tasks', dashboardTasks);
router.get('/dashboard/parties', requireModule('customers'), dashboardParties);
router.get('/dashboard/follow-ups', requireModule('customers'), dashboardFollowUps);
/* Calls, WhatsApps, emails, visits and meetings across the book — marketing's Activities page. */
router.get('/enquiries/activities', requireModule('enquiries'), listEnquiryActivities);
router.get('/enquiries/activity-types', requireModule('enquiries'), enquiryActivityTypes);
router.get('/enquiries', requireModule('enquiries'), listEnquiries);
/* Previous and next in the list the enquiry was opened from, and where it stands in it. */
router.get('/enquiries/:id/neighbours', requireModule('enquiries'), enquiryNeighbours);
router.post('/enquiries', requireModule('enquiries', 'write'), validate(enquirySchema), createEnquiry);
router.post('/enquiries/group', requireModule('enquiries', 'write'), validate(enquiryGroupSchema), createEnquiryGroup);
/* No module gate: a department that holds or held the enquiry may read it — checked inside. */
router.get('/enquiries/:id', getEnquiry);
router.get('/enquiries/:id/deletion', adminOnly, enquiryDeletionPreview);
router.get('/enquiries/:id/closing', adminOnly, enquiryClosePreviewHandler);
/* Admin closes an enquiry and records how it ended — dispatched, completed, cancelled [enquiryClosure.service]. */
router.get('/enquiry-close-outcomes', adminOnly, enquiryCloseOutcomes);
router.post('/enquiries/:id/close-out', adminOnly, validate(enquiryCloseOutSchema), closeEnquiryOut);
router.delete('/enquiries/:id', adminOnly, deleteEnquiryHandler);
router.patch('/enquiries/:id', requireModule('enquiries', 'write'), validate(enquiryUpdateSchema), updateEnquiry);
// A prospect's enquiry becomes a customer's: a new customer from the form, or one already on the register.
router.post('/enquiries/:id/customer', requireModule('enquiries', 'write'), validate(enquiryConvertSchema), convertEnquiryToCustomer);
router.post('/enquiries/:id/status', requireModule('enquiries', 'write'), validate(enquiryStatusSchema), setEnquiryStatus);
/*
 * The named actions [§C.1]. What a marketing person actually does — raise a sample, ask for a
 * price, confirm the order — rather than a stage picked out of a dropdown of twelve. Reading
 * the list is a read; doing one is a write.
 */
router.get('/enquiries/:id/actions', requireModule('enquiries'), listEnquiryActions);
router.post('/enquiries/:id/actions', requireModule('enquiries', 'write'), validate(enquiryActionSchema), applyEnquiryAction);
/* Logging a conversation with the buyer. Moves nothing; may set the next step. */
router.post('/enquiries/:id/activities', requireModule('enquiries', 'write'), validate(enquiryActivitySchema), logEnquiryActivity);
/* Writing to the buyer from the company number and mail; the conversation is the owner's. */
router.get('/enquiries/:id/messages', listEnquiryMessages);
/* Every paper on the enquiry — the Documents section — and one of them to open [enquiryDocuments.service]. */
router.get('/enquiries/:id/papers', listEnquiryPapers);
router.get('/enquiries/:id/papers/:type/:docId', enquiryPaperFile);
/* The papers to attach to a message: quote, enquiry and sample details, SO, invoice, dispatch details, LR. */
router.get('/enquiries/:id/attachables', listEnquiryDocuments);
router.post('/enquiries/:id/messages', requireModule('enquiries', 'write'), validate(enquiryMessageSchema), sendEnquiryMessage);
/* Marketing's own status for the enquiry — the dropdown on the enquiry and the list. */
router.post('/enquiries/:id/marketing-status', requireModule('enquiries', 'write'), validate(enquiryMarketingStatusSchema), setEnquiryMarketingStatus);
/* "Save & Mark as Checked", and the picture it was read from [the dashboard's enquiry panel]. */
router.post('/enquiries/:id/check', requireModule('enquiries', 'write'), validate(enquiryCheckSchema), checkEnquiry);
/* The expected delivery date, set by the enquiry's marketing person or an Admin; the departments working to it hear it. */
router.post('/enquiries/:id/edd', requireModule('enquiries', 'write'), validate(enquiryEddSchema), setEnquiryEdd);
router.post('/enquiries/:id/edd/models', requireModule('enquiries', 'write'), validate(enquiryModelEddSchema), setEnquiryModelEdds);
router.post('/enquiries/:id/dispatch-plan', requireModule('enquiries', 'write'), validate(enquiryDispatchPlanSchema), setEnquiryDispatchPlan);
router.get('/enquiries/:id/source', requireModule('enquiries'), enquirySource);
router.get('/enquiries/:id/source/image', requireModule('enquiries'), enquirySourceImage);
/* Everything that happened on the enquiry, for whoever may open it. */
router.get('/enquiries/:id/timeline', enquiryTimeline);
/* Handing it to another marketing person or an Admin, at any stage — Admin only [services/delegation.service.js]. */
router.get('/enquiries/:id/delegate', requireModule('enquiries', 'write'), listDelegationTargets);
router.post('/enquiries/:id/delegate', requireModule('enquiries', 'write'), validate(enquiryDelegateSchema), delegateEnquiryTo);
/*
 * A developed enquiry becoming a tool on the register. Both grants, because it writes to both
 * registers — and the mould half is production's, which is the point: cutting a tool is the
 * plant's decision to record, not marketing's to declare.
 */
router.post(
  '/enquiries/:id/promote-mould',
  requireModule('enquiries', 'write'),
  requireModule('moulds', 'write'),
  validate(promoteMouldSchema),
  promoteToMould
);

export default router;
