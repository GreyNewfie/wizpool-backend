export function shuffle<T>(array: T[]): T[] {
  for (let i = array.length - 1; i > 0; i--) {
    // Generate a random index from 0 to i
    const j = Math.floor(Math.random() * (i + 1));

    // Swap elements array[i] and array[j]
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

export function generateSnakeOrder<T>(players: T[], rounds: number): T[] {
  const pickOrder: T[] = [];

  for (let round = 0; round < rounds; round++) {
    if (round % 2 === 0) {
      pickOrder.push(...players);
    } else {
      pickOrder.push(...[...players].reverse());
    }
  }

  return pickOrder;
}
