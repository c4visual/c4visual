.\" Two columns, justified and hyphenated, with ligatures: typical for printed technical notes.
.nr PS 10
.nr VS 12
.nr LL 6.3i
.nr PO 1i
.nr FM 6.2i
.ds CH
.ds LF EDI Gateway 3.4
.ds RF \n(PN
.TL
EDI Gateway: Operating Notes
.2C
.NH 1
Purpose
.LP
The gateway exchanges purchase orders, delivery notes and invoices with suppliers and customers.
It converts the files of the ERP into the format of the partner and back.
An efficient configuration needs one profile for each partner.
.NH 1
Folders
.LP
Incoming files arrive in \fC/edi/in\fP, outgoing files leave from \fC/edi/out\fP.
A file that cannot be converted is moved to \fC/edi/error\fP together with a text file that explains the difficulty.
Never edit a file in the first two folders; the gateway may be reading it at that very moment.
.NH 1
Acknowledgements
.LP
Every partner confirms an interchange within the agreed time.
If the confirmation is missing, the gateway sends the interchange again, three times at most, and then raises alarm \fBEDI-7004\fP.
Ask the partner before you send it a fourth time, or the order may be delivered twice.
.NH 1
Alarms
.TS
box;
lB | lB
l | l.
Alarm	Meaning
_
EDI-7001	Certificate expires in 30 days
EDI-7004	No confirmation received
EDI-7010	Unknown partner number
EDI-7015	File larger than 20 MB
.TE
.NH 1
Certificates
.LP
Certificates are valid for two years.
Import the new one at least a week before the old one ends, choose \fIactivate later\fP and agree on the hour with the partner.
Otherwise both sides refuse the connection, and the difference is hard to find.
.NH 1
Restart
.LP
Stop the service with \fCedi-gateway stop\fP, wait until \fC/edi/work\fP is empty, then start it again.
Files that were being converted are taken up once more from the beginning.
