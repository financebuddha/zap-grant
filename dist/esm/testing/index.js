// src/testing/index.ts
function assertAllEndpointsMapped(endpoints, accessMap, publicFields) {
  const covered = /* @__PURE__ */ new Set([...Object.keys(accessMap), ...publicFields]);
  const missing = endpoints.filter((e) => !covered.has(e));
  if (missing.length > 0) {
    throw new Error(`Endpoints missing from accessMap/publicFields: ${missing.join(", ")}`);
  }
}
function assertAllTablesScoped(tables, scopedTables) {
  const missing = tables.filter((t) => !(t in scopedTables));
  if (missing.length > 0) {
    throw new Error(`Tables missing from scoped-tables declaration: ${missing.join(", ")}`);
  }
}
export {
  assertAllEndpointsMapped,
  assertAllTablesScoped
};
//# sourceMappingURL=index.js.map