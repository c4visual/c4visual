## Starting point

Test system of the ERP, signed in as a buyer. Supplier 70125 is released for the main plant, supplier 70288 is not released for the assembly plant.

## Test data

| Field | Value |
|---|---|
| Supplier | 70125 Musterlager GmbH |
| Receiving plant | Main plant |
| Line 10 | LA-6208, 200 pieces |
| Line 20 | LA-6310, 80 pieces |

## Steps

![Completed “Create purchase order” screen with a net value of EUR 1,882.00](picture:cadaa8d786fdeef9ed789e4079793e2cdab3f7e5298a2de608c4a63e8c0faed0)

| Step | Expected result |
|---|---|
| Enter the purchase order with the test data | The ERP suggests both prices, the net value is EUR 1,882.00 |
| Save | A purchase order number is assigned |
| Open the purchase order again | The receiving plant is locked, both lines are there |
| Second purchase order: supplier 70288, receiving plant: assembly plant; save | Message EK-2140 appears, nothing is saved |
| Change the quantity of line 10 to 2,000, save | The net value is above EUR 5,000, the purchase order waits for approval |
