# Reklamation_Grund__c and other names with __c

In the CRM every field and object a company has added itself ends with `__c`. Two underscores followed by `r` name the relation to another object.

`Reklamation_Grund__c` is the field *reason* on the object `Reklamation__c`. It is a list with nine values. The report of quality management counts by it, so a value may be renamed but never deleted: old complaints would lose their reason. Add new values under Settings → Objects → Fields.

`Grund_Reklamation__c` on the account is an old field that nobody fills any more.
