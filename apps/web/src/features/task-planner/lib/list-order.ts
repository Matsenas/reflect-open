import { z } from 'zod'
import type { PlannerTask } from './planner-task.ts'

/**
 * The order the user dragged the todos of the lists into: a list of task
 * signatures, compared within each list only. A todo it does not hold goes
 * after the ones it does, in note order.
 */
export const plannerListOrderSchema = z.array(z.string()).catch([])

/** Separates the parts of a signature; it never appears in a path or a title. */
export const SIGNATURE_SEPARATOR = '\u{0}'

/**
 * A todo's identity across runs of the app: its note, its title, and which of
 * the note's identical lines it is. A renamed todo loses its place.
 */
export function listOrderSignature(item: PlannerTask): string {
  return [item.task.notePath, item.title, item.occurrence].join(SIGNATURE_SEPARATOR)
}

/**
 * `items` in the stored `order`; todos the order does not hold keep their
 * relative order after the rest.
 */
export function sortByListOrder(
  items: readonly PlannerTask[],
  order: readonly string[],
): PlannerTask[] {
  const rank = new Map(order.map((signature, index) => [signature, index]))
  return items
    .map((item, index) => ({ item, index, rank: rank.get(listOrderSignature(item)) }))
    .sort((left, right) => {
      const byRank = (left.rank ?? Infinity) - (right.rank ?? Infinity)
      return Number.isNaN(byRank) || byRank === 0 ? left.index - right.index : byRank
    })
    .map(({ item }) => item)
}

/**
 * The stored order after `moved` is dropped at `index` of the list that
 * shows `list` (its todos in their current order). The list's todos take the
 * new order at the end of the stored one, which keeps the other lists'
 * orders; signatures of todos that no longer exist (`live`) are dropped.
 */
export function placeInListOrder(
  order: readonly string[],
  list: readonly PlannerTask[],
  moved: PlannerTask,
  index: number,
  live: ReadonlySet<string>,
): string[] {
  const movedSignature = listOrderSignature(moved)
  const sequence = list.map(listOrderSignature).filter((signature) => signature !== movedSignature)
  sequence.splice(Math.max(0, Math.min(index, sequence.length)), 0, movedSignature)
  const placed = new Set(sequence)
  const kept = order.filter((signature) => live.has(signature) && !placed.has(signature))
  return [...kept, ...sequence]
}
