// Matches the listing a person or agent can still read. Fragmented surfaces need a reviewed mask.
const limits = {islands: 1000, triangle: 3},
  /**
   * Group triangles that reach each other through shared vertex indices.
   * Equal positions under different indices stay apart, and one shared index is enough to connect.
   * @param {readonly number[]} triangles - Source-order corners of one primitive, within the reader's budget.
   * @returns {readonly (readonly number[])[]} Ascending face numbers of each island, ordered by first face.
   */
  findIslands = (triangles: readonly number[]): readonly (readonly number[])[] => {
    const islands = new Map<number, number[]>(),
      parents = new Map<number, number>(),
      // Path splitting keeps long strips near linear without recursion.
      root = (vertex: number): number => {
        let at = vertex,
          above = parents.get(at) ?? at
        while (above !== at) {
          parents.set(at, parents.get(above) ?? above)
          at = above
          above = parents.get(at) ?? at
        }
        return at
      }
    for (const [corner, vertex] of triangles.entries()) {
      const first = triangles[corner - (corner % limits.triangle)] ?? vertex
      parents.set(root(vertex), root(first))
    }
    for (let corner = 0; corner < triangles.length; corner += limits.triangle) {
      const key = root(triangles[corner] ?? corner),
        faces = islands.get(key) ?? []
      faces.push(corner / limits.triangle)
      islands.set(key, faces)
      if (islands.size > limits.islands) {
        throw new Error('More than 1,000 islands. The surface is too fragmented. Use a mask instead.')
      }
    }
    return [...islands.values()]
  }

export {findIslands}
