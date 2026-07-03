const express = require("express");
const { body } = require("express-validator");
const { protect } = require("../middleware/auth");
const { requestLeave, getMyLeaves, cancelLeave } = require("../controllers/leaveController");

const router = express.Router();
router.use(protect);

router.get("/",    getMyLeaves);
router.delete("/:id", cancelLeave);
router.post("/",
  [
    body("fromDate").isISO8601().withMessage("Invalid from date."),
    body("toDate").isISO8601().withMessage("Invalid to date."),
    body("leaveType").isIn(["CASUAL","SICK","EARNED","OTHER"]).withMessage("Invalid leave type."),
    body("reason").trim().notEmpty().withMessage("Reason is required."),
  ],
  requestLeave
);

module.exports = router;
