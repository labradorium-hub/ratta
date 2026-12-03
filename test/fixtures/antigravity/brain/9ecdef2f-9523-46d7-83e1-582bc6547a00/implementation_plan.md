# Implementation Plan - n8n Workflow Updates

## Goal
Fix issues preventing the successful execution of the LinkedIn Content System workflows, improve testability, and update API usage.

## User Review Required
> [!IMPORTANT]
> **Credential & ID Configuration**: The workflows contain placeholders like `YOUR_GOOGLE_SHEET_ID` and specific Telegram Chat IDs (`7500421235`). You **MUST** update these in the n8n editor after importing the JSON files.
> **Manual Trigger**: I am adding a **Manual Trigger** to the main workflow so you can run it immediately for testing, ignoring the Monday 9AM schedule.

## Proposed Changes

### 1. `n8n-linkedin-workflow.json.md`
-   **Add Manual Trigger**: Connect a `n8n-nodes-base.manualTrigger` to the `Calculate Week Number` node to allow on-demand execution.
-   **Update Gemini Model**: Switch from `gemini-pro` to `gemini-1.5-flash` for better performance and current API alignment.
-   **Calculated Week Logic**: Ensure week calculation clamps to a minimum of 1 (preventing potential "Week 0" issues if timezone differences occur on start date).
-   **Placeholder Clarity**: Ensure logical placeholders are clear.

### 2. `n8n-telegram-approval-workflow.json.md`
-   **Error Handling**: Add a check in `Extract Original Post`. If the user types "Looks good" without replying to a message, send a warning message back to Telegram saying "Please reply to the specific post you want to approve." (Currently it just returns empty and stops).

### 3. `AI Governance LinkedIn Content System.md`
-   **Update Documentation**:
    -   Mention the Manual Trigger.
    -   Clarify the need to replace Sheet IDs and Chat IDs.
    -   Add a "Debugging" section for common first-run issues.

## Verification Plan

### Automated Tests
-   *Not applicable for n8n JSON files directly.* Verification relies on inspecting the JSON structure and Logic.

### Manual Verification
-   **Visual Inspection**: I will verify the JSON structure is valid and the nodes are correctly connected.
-   **User Testing**:
    1.  User imports the updated JSONs.
    2.  User updates `YOUR_GOOGLE_SHEET_ID` and `Chat ID`.
    3.  User clicks "Execute Workflow" (using the new Manual Trigger) on the LinkedIn Workflow.
    4.  User verifies a message is received in Telegram.
    5.  User replies "Looks good" to that message.
    6.  User verifies the content is added to the Google Sheet.
