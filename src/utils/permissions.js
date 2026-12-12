const PERMISSIONS = {
  create_task_for_anyone: ['owner', 'parent', 'adult'],
  create_task_self: ['owner', 'parent', 'adult', 'kid'],
  edit_others_tasks: ['owner', 'parent'],
  invite_members: ['owner', 'parent'],
  remove_members: ['owner', 'parent'],
  change_roles: ['owner'],
  billing: ['owner'],
  post_announcement: ['owner', 'parent'],
  delete_family: ['owner'],
  manage_lists: ['owner', 'parent', 'adult', 'kid'],
};

function can(role, action) {
  return (PERMISSIONS[action] || []).includes(role);
}

function assertCan(role, action) {
  if (!can(role, action)) {
    const error = new Error('You do not have permission for this action');
    error.status = 403;
    throw error;
  }
}

module.exports = { can, assertCan, PERMISSIONS };
