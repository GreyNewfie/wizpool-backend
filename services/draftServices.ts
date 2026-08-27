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

export function generateLinearOrder<T>(players: T[], rounds: number): T[] {
  const pickOrder: T[] = [];

  for (let round = 0; round < rounds; round++) {
    pickOrder.push(...players);
  }

  return pickOrder;
}

export function generateWeightedOrder<T>(players: T[]): T[] {
  if (players.length !== 10) {
    throw new Error(
      'Weighted order is only suppported for pools with exactly 10 players',
    );
  }

  const draftOrderByPosition: Record<number, number[]> = {
    1: [1, 20, 26],
    2: [2, 16, 29],
    3: [3, 13, 30],
    4: [4, 18, 25],
    5: [5, 15, 27],
    6: [6, 19, 22],
    7: [7, 11, 28],
    8: [8, 17, 21],
    9: [9, 14, 23],
    10: [10, 12, 24],
  };

  const pickOrder: T[] = new Array<T>(30);

  players.forEach((player, index) => {
    const playerPosition = index + 1;
    const picks = draftOrderByPosition[playerPosition];

    picks.forEach((pickNum) => {
      pickOrder[pickNum - 1] = player;
    });
  });

  return pickOrder;
}
