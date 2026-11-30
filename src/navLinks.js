// The shop app's pages, for the top menu (App.js) and the Headcover Studio's own menu (the studio hides the top bar).
export const NAV_LINKS = [
  { to: "/Overview",          label: "Overview" },
  { to: "/",                  label: "Scheduler" },
  { to: "/order",             label: "Order Submission" },
  { to: "/customers",         label: "Customers" },
  { to: "/inventory",         label: "Inventory" },
  { to: "/inventory-ordered", label: "Inventory Ordered" },
  { to: "/digitizing",        label: "Digitizing" },
  { to: "/fur",               label: "Fur List" },
  { to: "/queue",             label: "Queue" },
  { to: "/cut",               label: "Cut List" },
  { to: "/ship",              label: "Ship" },
  { to: "/material-log",      label: "Material Log" },
  { to: "/departments",       label: "Departments" },
  { to: "/kanban/queue",      label: "Kanban Queue" },
  { to: "/sales",             label: "Sales" },
  { to: "/sewing-priority",   label: "Sewing Priority" },
  { to: "/needlepoint",       label: "Needlepoint" },
  { to: "/photo-station",     label: "Social Media Camera App" },
  { to: "/headcover-studio",  label: "Headcover Studio" },
  // Hidden for now (routes still exist): Sewing Calendar, Embroidery Calendar,
  // Schedule Approvals, Conflicts, Scheduling Settings
];
