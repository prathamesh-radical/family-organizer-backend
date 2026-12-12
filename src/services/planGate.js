function isPro(plan) {
  return plan === 'pro';
}

function isPlusOrPro(plan) {
  return plan === 'plus' || plan === 'pro';
}

function assertPro(membership, feature = 'This feature') {
  if (!isPro(membership.plan) && process.env.ALLOW_PRO_FEATURES !== 'true') {
    // Demo mode: allow planning endpoints but mark upgradeSuggested
    return {
      allowed: true,
      demo: true,
      upgradeSuggested: true,
      message: `${feature} is a Family Pro feature. Demo mode enabled for local testing.`,
    };
  }
  return { allowed: true, demo: false, upgradeSuggested: false };
}

module.exports = {
  isPro,
  isPlusOrPro,
  assertPro,
};
