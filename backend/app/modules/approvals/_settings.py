"""Organization-level settings of the approvals module.

No model or service imports: ``module.py`` reads this at discovery time, and
importing them there registers the tables twice under pytest's
``--import-mode=importlib``.
"""

# Lets an admin decide on a request they raised themselves. Off by default,
# because separation of duties is the point of an approval; for organizations
# where the admin is the only approver.
SELF_APPROVE_SETTING = 'allow_admin_self_approve'
