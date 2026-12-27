// Read environment values at the UI/server boundary. Domain functions receive
// explicit dates and IDs so replaying the same snapshot stays deterministic.
export const uid = () => crypto.randomUUID();
export const today = () =>
  new Date(Date.now() + 28800000).toISOString().slice(0, 10);
