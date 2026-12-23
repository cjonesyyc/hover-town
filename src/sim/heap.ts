/** Numbers handed out lowest cost first, for shortest ways. Equal costs come out in a fixed order. */
export const createHeap = () => {
  const cost: number[] = [], item: number[] = [];
  const swap = (a: number, b: number) => {
    [cost[a], cost[b]] = [cost[b]!, cost[a]!];
    [item[a], item[b]] = [item[b]!, item[a]!];
  };
  return {
    get size() { return item.length; },
    push: (value: number, at: number) => {
      let i = item.length;
      item.push(value);
      cost.push(at);
      for (let up = (i - 1) >> 1; i > 0 && cost[up]! > cost[i]!; i = up, up = (i - 1) >> 1) swap(i, up);
    },
    pop: (): { value: number; at: number } => {
      const top = { value: item[0]!, at: cost[0]! }, value = item.pop()!, at = cost.pop()!;
      if (!item.length) return top;
      item[0] = value;
      cost[0] = at;
      for (let i = 0; ;) {
        const l = i * 2 + 1, r = l + 1;
        let least = i;
        if (l < item.length && cost[l]! < cost[least]!) least = l;
        if (r < item.length && cost[r]! < cost[least]!) least = r;
        if (least === i) return top;
        swap(i, least);
        i = least;
      }
    },
  };
};
