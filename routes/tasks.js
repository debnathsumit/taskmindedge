const express = require("express");
const { protect, adminOnly } = require("../middleware/auth");
const {
  createTask, editTask, approveTask, reassignTask, deleteTask,
  getMyTasks, getAssignedByMe, getAllTasks, getTaskWork, exportTasks,
} = require("../controllers/taskController");

const router = express.Router();
router.use(protect);

router.get("/my",              getMyTasks);
router.get("/assigned",        getAssignedByMe);
router.get("/all",             adminOnly, getAllTasks);
router.get("/export",          exportTasks);
router.get("/:id/work",        getTaskWork);

router.post("/",               createTask);
router.post("/:id/reassign",   reassignTask);      // admin or assignee (enforced in controller)
router.put("/:id",             adminOnly, editTask);
router.patch("/:id/approve",   adminOnly, approveTask);
router.delete("/:id",          deleteTask);

module.exports = router;
