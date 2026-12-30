import type { Me } from '../../../../shared/auth.ts';
import type { GraveDetail } from '../../../../shared/friedhof/graves.ts';

/** What the grave page (lane l1) hands to the parts of the other lanes: BurialsPart, RightPart, StepsPart, ClaimsPart, MarkersPart. */
export interface GravePartProps {
  me: Me;
  grave: GraveDetail;
  /** Call after a write: the grave page loads the grave and its state again. */
  onChange: () => void;
}
