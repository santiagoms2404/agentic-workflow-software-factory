import type { Ticket } from "../contracts/ticket.ts";

export function lightTicketCycle(tickets: readonly Pick<Ticket, "id" | "depends_on">[]): readonly string[] | null {
  const visiting = new Set<string>(), visited = new Set<string>(), trail: string[] = [];
  const visit = (id: string): readonly string[] | null => {
    if (visiting.has(id)) return [...trail.slice(trail.indexOf(id)), id];
    if (visited.has(id)) return null;
    const ticket = tickets.find(ticket => ticket.id === id);
    if (ticket === undefined) return null;
    visiting.add(id); trail.push(id);
    for (const dependency of ticket.depends_on) {
      const cycle = visit(dependency);
      if (cycle !== null) return cycle;
    }
    trail.pop(); visiting.delete(id); visited.add(id);
    return null;
  };
  for (const ticket of tickets) {
    const cycle = visit(ticket.id);
    if (cycle !== null) return cycle;
  }
  return null;
}
