/* Admin / owner route guards for the Bonsai portal.
   Authorization uses app_metadata.role, which users cannot edit. */
(function (global) {
  function roleOf(user) {
    return (user && user.app_metadata && user.app_metadata.role) || '';
  }

  function redirectNonAdmin(user) {
    var role = roleOf(user);
    if (role === 'owner' || role === 'manager') {
      location.href = '../owner/dashboard.html';
    } else {
      location.href = '../app/index.html';
    }
  }

  function loginRedirectUrl() {
    var next = location.pathname + location.search + location.hash;
    return 'index.html?next=' + encodeURIComponent(next);
  }

  async function requireAdmin(sb) {
    var result = await sb.auth.getSession();
    var session = result.data && result.data.session;
    if (!session) {
      location.href = loginRedirectUrl();
      return null;
    }
    if (roleOf(session.user) !== 'admin') {
      redirectNonAdmin(session.user);
      return null;
    }
    return session;
  }

  async function requireAdminOrPropertyOwner(sb, propertyId) {
    var result = await sb.auth.getSession();
    var session = result.data && result.data.session;
    if (!session) {
      location.href = loginRedirectUrl();
      return null;
    }
    if (roleOf(session.user) === 'admin') return session;
    if (!propertyId) {
      redirectNonAdmin(session.user);
      return null;
    }
    var own = await sb
      .from('property_owners')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('property_id', propertyId)
      .maybeSingle();
    if (!own.data) {
      redirectNonAdmin(session.user);
      return null;
    }
    return session;
  }

  global.BonsaiAdminGuard = {
    roleOf: roleOf,
    requireAdmin: requireAdmin,
    requireAdminOrPropertyOwner: requireAdminOrPropertyOwner,
    loginRedirectUrl: loginRedirectUrl,
  };
})(window);
