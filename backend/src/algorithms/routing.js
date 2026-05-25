// Заготовки алгоритмов маршрутизации: Dijkstra, A*, упрощённый VRP

/**
 * Базовое представление графа: список вершин и рёбер с весами.
 * В реальной системе граф можно строить на основе данных картографического API.
 */

function dijkstra(graph, startNodeId) {
  // graph: { [nodeId]: { neighbors: { [neighborId]: weight } } }
  const distances = {};
  const visited = new Set();

  Object.keys(graph).forEach((nodeId) => {
    distances[nodeId] = Infinity;
  });
  distances[startNodeId] = 0;

  while (visited.size < Object.keys(graph).length) {
    let currentNode = null;
    let currentDistance = Infinity;

    Object.keys(distances).forEach((nodeId) => {
      if (!visited.has(nodeId) && distances[nodeId] < currentDistance) {
        currentDistance = distances[nodeId];
        currentNode = nodeId;
      }
    });

    if (currentNode === null) break;
    visited.add(currentNode);

    const neighbors = graph[currentNode].neighbors || {};
    Object.entries(neighbors).forEach(([neighborId, weight]) => {
      const newDistance = distances[currentNode] + weight;
      if (newDistance < distances[neighborId]) {
        distances[neighborId] = newDistance;
      }
    });
  }

  return distances;
}

function aStar(graph, startNodeId, goalNodeId, heuristic) {
  // heuristic: (nodeId) => приблизительная «стоимость» до цели
  const openSet = new Set([startNodeId]);
  const cameFrom = {};

  const gScore = {};
  const fScore = {};

  Object.keys(graph).forEach((nodeId) => {
    gScore[nodeId] = Infinity;
    fScore[nodeId] = Infinity;
  });

  gScore[startNodeId] = 0;
  fScore[startNodeId] = heuristic(startNodeId);

  while (openSet.size > 0) {
    let current = null;
    let currentF = Infinity;

    openSet.forEach((nodeId) => {
      if (fScore[nodeId] < currentF) {
        currentF = fScore[nodeId];
        current = nodeId;
      }
    });

    if (current === goalNodeId) {
      // восстановление пути
      const path = [current];
      while (cameFrom[current]) {
        current = cameFrom[current];
        path.unshift(current);
      }
      return path;
    }

    openSet.delete(current);
    const neighbors = graph[current].neighbors || {};

    Object.entries(neighbors).forEach(([neighborId, weight]) => {
      const tentativeG = gScore[current] + weight;
      if (tentativeG < gScore[neighborId]) {
        cameFrom[neighborId] = current;
        gScore[neighborId] = tentativeG;
        fScore[neighborId] = tentativeG + heuristic(neighborId);
        if (!openSet.has(neighborId)) {
          openSet.add(neighborId);
        }
      }
    });
  }

  return null; // путь не найден
}

/**
 * Упрощённый VRP: «жадный» алгоритм ближайшего соседа.
 * vehicles: [{ id, capacity }]
 * orders: [{ id, lat, lng, weight }]
 */
function simpleVRP(vehicles, orders, distanceFn) {
  const routes = vehicles.map((v) => ({
    vehicleId: v.id,
    remainingCapacity: v.capacity,
    orderIds: [],
  }));

  const unassigned = new Set(orders.map((o) => o.id));

  routes.forEach((route) => {
    let currentPoint = null; // склад/депо можно задать отдельно

    while (true) {
      let bestOrderId = null;
      let bestDistance = Infinity;

      unassigned.forEach((orderId) => {
        const order = orders.find((o) => o.id === orderId);
        if (!order || order.weight > route.remainingCapacity) return;

        const d = distanceFn(currentPoint, order);
        if (d < bestDistance) {
          bestDistance = d;
          bestOrderId = orderId;
        }
      });

      if (bestOrderId === null) break;

      const bestOrder = orders.find((o) => o.id === bestOrderId);
      route.orderIds.push(bestOrderId);
      route.remainingCapacity -= bestOrder.weight;
      unassigned.delete(bestOrderId);
      currentPoint = bestOrder;
    }
  });

  return { routes, unassigned: Array.from(unassigned) };
}

module.exports = {
  dijkstra,
  aStar,
  simpleVRP,
};


