// 별포 BYEOLPO — _stubs/_null.js
// The empty system: used when a system has neither a real module nor a stub
// (`__bp.fallbacks` reason 'no-stub'), or when its stub failed too. It has a name and no hooks,
// so callers that check `typeof ctx.sys.x.method === 'function'` degrade gracefully.

/**
 * @param {any} ctx
 * @param {string} name   manifest name of the system this instance stands in for
 * @returns {{name: string, isNull: true}}
 */
export default function create(ctx, name) {
  return { name, isNull: true };
}
