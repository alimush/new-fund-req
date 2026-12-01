import { hasPermission, PERMISSIONS } from "@/lib/permission";

export function canAccessCheques(permissions) {
  return hasPermission(permissions, PERMISSIONS.CHEQUES);
}

export function canEditChequeLayout(permissions) {
  return hasPermission(permissions, PERMISSIONS.CHEQUES_FIELD_LAYOUT);
}

export function canManageChequePrintSettings(permissions) {
  return hasPermission(permissions, PERMISSIONS.MANAGE_PERMISSIONS);
}

/** حذف صك نهائياً من التقارير — لكل مستخدمي الصكوك */
export function canDeleteCheque(permissions) {
  return hasPermission(permissions, PERMISSIONS.CHEQUES);
}

export function canPrintCheque(permissions) {
  return hasPermission(permissions, PERMISSIONS.MANAGE_PERMISSIONS);
}
