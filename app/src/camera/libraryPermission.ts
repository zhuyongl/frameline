export interface PermissionLike {
  granted: boolean;
  status?: string;
  accessPrivileges?: string;
  canAskAgain?: boolean;
}

export interface LibraryPermissionOutcome {
  granted: boolean;
  needsSettings: boolean;
}

export function isPermissionGranted(permission: PermissionLike | null): boolean {
  if (!permission) {
    return false;
  }
  return (
    permission.granted ||
    permission.status === 'granted' ||
    permission.accessPrivileges === 'limited'
  );
}

/**
 * 按需检查并请求相册权限：已授权或已永久拒绝时不再重复弹窗。
 */
export async function ensureLibraryPermission(
  getCurrent: () => Promise<PermissionLike>,
  request: () => Promise<PermissionLike>,
): Promise<LibraryPermissionOutcome> {
  const current = await getCurrent();
  if (isPermissionGranted(current)) {
    return { granted: true, needsSettings: false };
  }
  if (current.canAskAgain === false) {
    return { granted: false, needsSettings: true };
  }
  const requested = await request();
  if (isPermissionGranted(requested)) {
    return { granted: true, needsSettings: false };
  }
  return {
    granted: false,
    needsSettings: requested.canAskAgain === false,
  };
}
