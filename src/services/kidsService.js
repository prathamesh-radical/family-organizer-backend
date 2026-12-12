const pool = require('../config/db');
const { addFeed, addNotification } = require('./familyService');

async function awardStars({ familyId, userId, taskId, stars = 5, reason }) {
  await pool.query(
    `UPDATE family_members
     SET stars = stars + :stars, weekly_stars = weekly_stars + :stars
     WHERE family_id = :familyId AND user_id = :userId AND status = 'active'`,
    { familyId, userId, stars }
  );

  await pool.query(
    `INSERT INTO star_ledger (family_id, user_id, task_id, stars, reason)
     VALUES (:familyId, :userId, :taskId, :stars, :reason)`,
    { familyId, userId, taskId, stars, reason }
  );
}

async function handleKidCompletion({ membership, task, user, family }) {
  const kidApproval = family?.kid_approval_required !== 0;

  if (membership.role === 'kid' && kidApproval) {
    await pool.query(
      `UPDATE tasks
       SET status = 'pending', approval_status = 'pending_approval', completed_by = :userId
       WHERE id = :id`,
      { id: task.id, userId: user.id }
    );

    const [parents] = await pool.query(
      `SELECT user_id FROM family_members
       WHERE family_id = :familyId AND role IN ('owner', 'parent') AND status = 'active'`,
      { familyId: membership.family_id }
    );

    for (const parent of parents) {
      await addNotification(
        parent.user_id,
        membership.family_id,
        'Kid task approval',
        `${user.name} marked "${task.title}" complete — please approve`,
        'kid_approval',
        task.id
      );
    }

    return { pendingApproval: true };
  }

  await awardStars({
    familyId: membership.family_id,
    userId: user.id,
    taskId: task.id,
    stars: 5,
    reason: `Completed task: ${task.title}`,
  });

  await addFeed(
    membership.family_id,
    user.id,
    'stars_earned',
    `${user.name} earned ⭐ 5 stars`,
    task.id,
    'task'
  );

  return { pendingApproval: false, starsAwarded: 5 };
}

module.exports = {
  awardStars,
  handleKidCompletion,
};
