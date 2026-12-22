import { isInstructionLike } from '../../injection/score.js';
import type { MeasuredAttribute } from '../measured.js';

// A label such as aria-label or alt is read by agents as text. Only commands matter here: a plain
// label is normal, so the check is the same instruction score used for hidden text.
export function checkSuspiciousMetadata(attribute: MeasuredAttribute): string | undefined {
  if (!isInstructionLike(attribute.value)) {
    return undefined;
  }
  return `attribute ${attribute.name}`;
}
