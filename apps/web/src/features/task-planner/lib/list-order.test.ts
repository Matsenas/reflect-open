import { describe, expect, it } from 'vitest'
import { makeOpenTask } from '@reflect/core/testing'
import {
  SIGNATURE_SEPARATOR,
  listOrderSignature,
  placeInListOrder,
  sortByListOrder,
} from './list-order.ts'
import { buildPlannerTasks, type PlannerTask } from './planner-task.ts'

function tasks(...titles: string[]): PlannerTask[] {
  const rows = titles.map((title, index) => {
    return makeOpenTask({ markdown: title, notePath: 'notes/a.md', astPath: [index] })
  })
  return [...buildPlannerTasks(rows).values()]
}

function titles(items: readonly PlannerTask[]): string[] {
  return items.map((item) => item.title)
}

describe('list order', () => {
  it('sorts by the stored order and keeps unknown todos after, in note order', () => {
    const [one, two, three, four] = tasks('one', 'two', 'three', 'four')
    const order = [listOrderSignature(three!), listOrderSignature(one!)]

    expect(titles(sortByListOrder([one!, two!, three!, four!], order))).toEqual([
      'three',
      'one',
      'two',
      'four',
    ])
  })

  it('places a moved todo at the drop index and keeps other lists’ entries', () => {
    const [one, two, three, other] = tasks('one', 'two', 'three', 'other')
    const live = new Set([one!, two!, three!, other!].map(listOrderSignature))
    const stored = [
      listOrderSignature(other!),
      ['notes/gone.md', 'gone', '0'].join(SIGNATURE_SEPARATOR),
    ]

    const order = placeInListOrder(stored, [one!, two!, three!], three!, 0, live)

    expect(order).toEqual([
      listOrderSignature(other!),
      listOrderSignature(three!),
      listOrderSignature(one!),
      listOrderSignature(two!),
    ])
    expect(titles(sortByListOrder([one!, two!, three!], order))).toEqual(['three', 'one', 'two'])
  })

  it('adds a todo from another list at the index, clamped to the end', () => {
    const [one, two, incoming] = tasks('one', 'two', 'incoming')
    const live = new Set([one!, two!, incoming!].map(listOrderSignature))

    const order = placeInListOrder([], [one!, two!], incoming!, 9, live)

    expect(titles(sortByListOrder([one!, two!, incoming!], order))).toEqual([
      'one',
      'two',
      'incoming',
    ])
  })
})
