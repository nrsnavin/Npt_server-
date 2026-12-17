import { isManagement } from '../utils/departments.js';
import asyncHandler from '../utils/asyncHandler.js';
import { gatherFindings } from '../services/plantFindings.service.js';
import { reviewFindings, reviewModelConfigured } from '../services/plantReview.llm.js';

/**
 * The review: what matters now [BLUEPRINT §25].
 *
 * Read only. Reading the brief changes nothing, and nothing on it raises a to-do — not even by a
 * press: the app writes no to-dos of its own [services/task.service.js]. Each finding links to
 * the record, where the work itself is done. There is no path here by which a model writes to
 * anything.
 */

/**
 * Who sees which slice.
 *
 * **Management and admins see the whole plant.** That is the audience §25's red flag is for, and
 * a managing director asking "is the plant alright" wants every department's trouble in one
 * ordering, not their own.
 *
 * **Everybody else sees what their department can clear.** A despatch clerk can do nothing about
 * a held press, and a brief that tells them about one is a brief they stop reading — which costs
 * the mornings it would have been useful. `?scope=plant` lets a department reader ask for the
 * wider view deliberately; it is not what their screen loads.
 */
function scopeFor(req) {
  const wide = isManagement(req.user);
  /* Asking for the whole plant is for somebody an administrator has placed. An account with no
     department has no screens that show these figures, which is what the argument below rests
     on — it read the whole plant here all the same. */
  if (req.query.scope === 'plant' && (wide || req.user.department)) {
    return { department: undefined, wide: true };
  }
  if (wide) return { department: undefined, wide: true };
  return { department: req.user.department, wide: false };
}

export const plantReview = asyncHandler(async (req, res) => {
  const { department, wide } = scopeFor(req);

  if (!wide && !department) {
    /* No department and not management: there is no slice to show, and saying so quietly beats
       a red box on a dashboard an administrator has not finished setting up. */
    res.json({
      success: true,
      data: { findings: [], picks: [], summary: null },
      meta: { from: 'rules', configured: reviewModelConfigured(), scope: null },
    });
    return;
  }

  const findings = await gatherFindings({ department });
  /* The scope is part of the cache key: a department's slice is ranked as a slice, and the same
     problem can sit differently in its own department's brief than in the whole plant's. */
  const review = await reviewFindings(findings, { scope: wide ? 'plant' : department });

  /*
   * The findings are returned in full alongside the ranking, in severity order.
   *
   * Deliberately both. The screen draws the ranked few, and having the rest lets it offer
   * "everything else" without a second request — and lets somebody see that the review left
   * something out, which is the only way a ranking can be argued with.
   */
  res.json({
    success: true,
    data: {
      findings,
      picks: review.picks,
      summary: review.summary,
    },
    meta: {
      /* So the panel can say whether a model or the plant's own arithmetic ordered this. */
      from: review.from,
      configured: reviewModelConfigured(),
      scope: wide ? 'plant' : department,
      reviewedAt: new Date(),
      total: findings.length,
    },
  });
});

