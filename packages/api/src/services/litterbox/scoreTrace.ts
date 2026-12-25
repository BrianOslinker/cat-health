import { petsTooCloseToCall } from '../pets/weightMatch.ts';
import type { VerdictInput } from '../verdicts/eventVerdicts.ts';
import {
  analyzeVisit,
  LITTERBOX_RULES_VERSION,
  type VisitAnalysis,
} from './analyzeVisit.ts';

/** Changes whenever the same trace, weights and rules can score differently. */
const TRACE_ANALYZER = `litterbox-rules ${LITTERBOX_RULES_VERSION}`;

export interface TraceScore {
  analysis: VisitAnalysis;
  /** The pets the trace's weight fits; none when no pet was on the scale. */
  candidates: number[];
  verdict: VerdictInput;
}

/** Judges a visit's weight trace by the box's and the cats' rules, as a verdict to store. */
export function scoreTrace(
  input: Parameters<typeof analyzeVisit>[0],
): TraceScore {
  const analysis = analyzeVisit(input);
  const { petId, catWeightG, eliminationType, segments } = analysis;
  // A weight of 0 marks a cat listed only for its rules.
  const references = new Map(
    input.cats
      .filter(({ weightG }) => weightG > 0)
      .map((cat) => [cat.petId, cat.weightG]),
  );
  const candidates =
    petId === null
      ? []
      : catWeightG === null
        ? [petId]
        : petsTooCloseToCall(references, petId, catWeightG);

  return {
    analysis,
    candidates,
    verdict: {
      source: 'server',
      analyzer: TRACE_ANALYZER,
      result: {
        candidates,
        ...(catWeightG === null
          ? {}
          : { cat_weight_g: Math.round(catWeightG) }),
        elimination_type: eliminationType,
        segments,
      },
      inputs: { reference_weights: Object.fromEntries(references) },
    },
  };
}
