import type { BudgetLine, WorldState } from '@/domain/schemas'
import { updateProgramsFor } from '../budget'
import { budgetLinePct, setBudgetLine } from '../finance'

/** Raises or cuts a line of the civilian budget by points of GDP. */
export function changeLine(state: WorldState, id: string, line: BudgetLine, by: number): void {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  if (!n.finance) return
  setBudgetLine(n, e, line, budgetLinePct(e, n, line) + by)
  updateProgramsFor(state, e, n)
}
