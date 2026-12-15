import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import * as assistant from '../controllers/aiAssistantController.js';

// AI assistant: open to every signed-in user; each report it reads checks the
// module and permission its own page needs (services/ai/*Tools.js).
const router = Router();
router.use(authenticate);
router.get('/assistant', assistant.assistantStatus);
router.post('/assistant/ask', assistant.assistantAsk);
// The person's own saved conversations.
router.get('/assistant/conversations', assistant.conversations);
router.get('/assistant/conversations/:id', assistant.conversation);
router.delete('/assistant/conversations/:id', assistant.removeConversation);

export default router;
