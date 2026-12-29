/* Admin / owner route guards for the Bonsai portal.
   Authorization uses app_metadata.role, which users cannot edit. */
(function (global) {
  function roleOf(user) {
    return (user && user.app_metadata && user.app_metadata.role) || '';
  }

  async function redirectNonAdmin(sb, user) {
    var role = roleOf(user);
    if (sb && user) {
      var membership = await sb
        .from('partner_users')
        .select('partner_id, partners(is_default)')
        .eq('user_id', user.id)
        .maybeSingle();
      if (membership.data && membership.data.partners && membership.data.partners.is_default !== true) {
        location.href = '../partner/';
        return;
      }
    }
    if (role === 'owner' || role === 'manager') {
      location.href = '../owner/dashboard.html';
    } else {
      location.href = '../app/index.html';
    }
  }

  async function requireAdmin(sb) {
    var result = await sb.auth.getSession();
    var session = result.data && result.data.session;
    if (!session) {
      location.href = 'index.html';
      return null;
    }
    if (roleOf(session.user) !== 'admin') {
      await redirectNonAdmin(sb, session.user);
      return null;
    }
    return session;
  }

  async function requireAdminOrPropertyOwner(sb, propertyId) {
    var result = await sb.auth.getSession();
    var session = result.data && result.data.session;
    if (!session) {
      location.href = 'index.html';
      return null;
    }
    if (roleOf(session.user) === 'admin') return session;
    if (!propertyId) {
      await redirectNonAdmin(sb, session.user);
      return null;
    }
    var own = await sb
      .from('property_owners')
      .select('id')
      .eq('user_id', session.user.id)
      .eq('property_id', propertyId)
      .maybeSingle();
    if (!own.data) {
      await redirectNonAdmin(sb, session.user);
      return null;
    }
    return session;
  }

  global.BonsaiAdminGuard = {
    roleOf: roleOf,
    requireAdmin: requireAdmin,
    requireAdminOrPropertyOwner: requireAdminOrPropertyOwner,
  };
})(window);
