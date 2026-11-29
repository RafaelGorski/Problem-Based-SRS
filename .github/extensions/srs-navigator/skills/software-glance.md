# Software Glance

> **Step 2 of 5** in the Problem-Based SRS process.

> The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) when, and only when, they appear in all capitals, as shown here.
>
> **Note:** In Customer Problem notation, `must/expects/hopes` are classification verbs indicating severity class; they are not BCP 14 normative keywords.

> **Writing standard (STE):** Write every artifact, interview question, and summary of this step in plain English. Use ASD-STE100 Simplified Technical English as the guideline: short sentences, one requirement or instruction in each sentence, the active voice, and one word for one meaning. Follow [`writing-style.md`](writing-style.md). STE does not change IDs, BCP 14 keywords, or the CP classification verbs.

---

## Scope

| Aspect | Boundary |
|--------|----------|
| **This skill does** | Design the first abstract representation of a software solution |
| **This skill does NOT** | Specify Customer Needs, define Software Vision, or write Requirements |
| **Input from** | Step 0: Business Context (business-context skill) + Step 1: Customer Problems (customer-problems skill) |
| **Output to** | Step 3: Customer Needs (customer-needs skill) |

---

## Definition

A **Software Glance (SG)** is the rough idea of a software solution that emerges after understanding customer problems. It represents what is in the software analyst's mind as an abstract view of the solution—the very first representation before detailed analysis.

**What a Software Glance IS:**
- A high-level description of what the software will do (natural language narrative)
- An identification of system boundaries, actors, and interfaces
- A conceptual view of main components and data needs
- A Mermaid UML diagram showing system boundaries, actors, and interactions (mandatory)

**What a Software Glance is NOT:**
- Customer Needs (outcomes the software must provide) → Step 3
- Software Vision (detailed positioning, stakeholders, features, architecture) → Step 4
- Software Requirements (functional/non-functional specs) → Step 5

> **SG vs Software Vision:** The Software Glance is a rough starting point; the Software Vision (Step 4) enhances it with positioning, stakeholder analysis, feature lists, architecture decisions, and environment constraints. Do not add these details here.
>
> 🔗 **See also:** [Software Vision (Step 4)](software-vision.md) — drills down from this glance into detailed positioning, features, and architecture.

## Input (from Steps 0 and 1)

This skill expects output from the **business-context** skill and the **customer-problems** skill:

### 1. Business Context (from Step 0)
The structured business context document (`00-business-context.md`) containing project identity, business principles, stakeholders, domain boundaries, constraints, and success criteria. This provides the foundational understanding for designing the solution.

### 2. Customer Problems (CPs)
Problems expressed using this notation: `[Noun] [Verb] [Object] [Penalty]`

| Element | Description |
|---------|-------------|
| **Noun** | Subject suffering the problem (company, stakeholder, customer) |
| **Verb** | Severity: **must** (obligation), **expects** (expectation), **hopes** (hope) |
| **Object** | The difficulty that is the source of the problem |
| **Penalty** | Cost, pain, or consequence (optional if evident) |

> **Note:** If you don't have properly formatted CPs, first use the `customer-problems` skill.

## Task (Single Responsibility)

**Synthesize a Software Glance** by analyzing Customer Problems and producing an abstract solution view.

### Discovery Interview (Mandatory)

**STOP. Do NOT generate the Software Glance during this phase.** Your only job is to understand the solution space well enough to design accurate system boundaries.

This is a required interaction. STOP and ask the user to clarify what you cannot infer. Use the ask_user tool if available; otherwise ask directly in chat and wait for an answer.

> **Autopilot / non-interactive mode does NOT waive this interview.** Conducting it *is* part of the deliverable — it is not an ambiguity to resolve autonomously. Do not treat "the user is away", "bias to action", or "autopilot is active" as grounds to skip. If no user is available to answer, you MUST still post the questions and wait. Proceed without answers ONLY when every Skip Condition below is literally satisfied; inferring context from a README or source code is exactly what this interview prevents and does NOT by itself satisfy those conditions.

#### Interview Cadence

- Ask **2-3 questions per round**, then STOP and wait for answers.
- Treat the Business Context and Customer Problems documents as anchors.
- One round is the default. Add a second only if answers leave material gaps.
- **Assert-then-confirm, not menu-with-escape.** When the CPs clearly imply certain actors or integrations, state your inference and ask to confirm.

#### What to Ask (adapt to context)

**Round 1 — Solution Boundaries:**
- What existing systems must this solution integrate with? (Identifies external systems)
- Who are the different user roles that will interact with the system? (Identifies actors)
- Is this a web application, mobile app, desktop tool, embedded system, or something else? (Identifies interfaces)

**Round 2 (only if gaps remain):**
- Are there any technology constraints already decided? (Helps scope the glance)
- Should this replace or complement existing systems?

#### Skip Conditions

Skip the interview when ALL of these are true:
- The Business Context includes clear "Existing Systems" and "Stakeholders" sections
- CPs explicitly mention the actors and their interactions
- The user's prompt specifies the system type and key integrations

When skipping, state in one line what you're using as the basis and proceed.

---

### Reasoning Steps

1. **For each CP**: Identify what solution element it implies (interface, data, integration)
2. **Group**: Cluster related implications into coherent components
3. **Identify actors**: Who will interact with the system?
4. **Identify integrations**: What existing systems are mentioned?
5. **Synthesize**: Combine into a cohesive high-level description

### Stop Criteria

**STOP** when you have produced:
- A narrative description of the software
- System boundary (actors + external systems)
- A Mermaid UML diagram of the system
- High-level components
- Interfaces table
- Data considerations
- Traceability to CPs

**DO NOT PROCEED** to specify Customer Needs, Software Vision, or Requirements.

## Output Template

```markdown
## Software Glance: [Solution Name]

### Description
[3-5 sentence narrative: what the software will do, who interacts with it, main interfaces, how data is managed. Use natural language, not bullet points.]

### System Diagram

```mermaid
%% Mermaid block diagram showing system boundaries, actors, and main interfaces
%% Use flowchart, C4Context, or block-beta as appropriate
```

### System Boundary

**Actors:**
- [Actor name]: [Role/interaction description]

**External Systems:**
- [System name]: [Integration purpose]

### High-Level Components
- **[Component]**: [Purpose in 1 sentence]

### Interfaces
| Interface | Type | Connected To | Purpose |
|-----------|------|--------------|---------|
| [Name] | [Web/LAN/API/Local] | [Actor/System] | [Brief purpose] |

### Data Considerations
[What data MUST be stored, where it originates, general persistence needs]

### Traceability
| CP | How Glance Addresses It |
|----|-------------------------|
| CP.1 | [Brief explanation] |
```

### Handoff to Next Step

After generating the Software Glance, instruct the user:

> ✅ **Software Glance complete.** To continue the Problem-Based SRS process:
> 
> **Next Step:** Run `/problem-based-srs needs` to specify Customer Needs based on this Software Glance and the Customer Problems.
> 
> The Software Glance provides boundaries and direction for identifying what outcomes the software must provide.

## Constraints (Scope Boundaries)

| DO | DO NOT |
|----|--------|
| Keep descriptions conceptual | Specify functional requirements |
| Define system boundaries | Define software architecture patterns |
| Identify interfaces and actors | Detail interface behavior or protocols |
| Note data persistence needs | Design database schema |
| Trace back to CPs | Specify Customer Needs (that's Step 3) |
| Use natural language narrative | Use technical specifications |
| Use Mermaid UML diagrams for system overview | Create detailed architectural diagrams |

> **Boundary Check:** If you find yourself writing "The system shall..." or describing user stories, STOP—you are entering Requirements territory. Return to conceptual description.

---

## Example

**Input:**

Business Context:
> A company has strong difficulties to effectively build relationships with its clients and is convinced that an information system such as a CRM can contribute to reduce these difficulties.

Customer Problems:
- CP.1: The company **must** ensure communication channels with all clients **otherwise** loss of contact affecting sales.
- CP.2: The company **must** consider statistics about customer feedback **otherwise** customer dissatisfaction and losses.
- CP.3: Clients **expect** the company answers their feedbacks **otherwise** frustration and reputation decrease.
- CP.4: The company **must** align sales strategies with customers' behavior **otherwise** miss sales opportunities.

**Output:**

```markdown
## Software Glance: CRM Software

### Description
The CRM software will interact with clients through a web interface allowing marketing, promotions, receiving feedbacks, and sending answers to clients. The CRM software will provide local interfaces to interact with the Manager. Data about clients, feedbacks, and sales history will be stored in a local database. The CRM software will include a LAN interface with the Sales Management Software.

### System Diagram

```mermaid
flowchart LR
    Clients([Company Clients])
    Manager([CRM Manager])
    AccMgr([Account Manager])
    SalesSW[(Sales Mgmt Software)]

    Clients -- "Web: feedback, promotions" --> CRM[CRM Software]
    CRM -- "Web: marketing, answers" --> Clients
    Manager -- "Local: statistics, reports" --> CRM
    AccMgr -- "Local: response management" --> CRM
    CRM -- "LAN: sales data sync" --> SalesSW
    SalesSW -- "LAN: purchase history" --> CRM
    CRM --- DB[(Local Database)]
```

### System Boundary

**Actors:**
- Company Clients: Submit feedback, receive promotions and marketing
- CRM Manager: Views statistics, analyzes customer relationships
- Account Manager: Manages client interactions, responds to feedback

**External Systems:**
- Sales Management Software: Provides sales history and purchase data

### High-Level Components
- **Web Portal**: Client-facing interface for communication and feedback
- **Management Interface**: Internal dashboard for managers
- **Database**: Persistent storage for client and interaction data
- **Integration Module**: Connection to existing Sales Management Software

### Interfaces
| Interface | Type | Connected To | Purpose |
|-----------|------|--------------|---------|
| Client Portal | Web | Company Clients | Marketing, feedback, promotions |
| Manager Dashboard | Local | CRM Manager, Account Manager | Statistics, response management |
| Sales Integration | LAN | Sales Management Software | Sales data synchronization |

### Data Considerations
Client contact information, feedback records, interaction history, and sales data stored locally. Data originates from client web submissions and Sales Management Software integration.

### Traceability
| CP | How Glance Addresses It |
|----|-------------------------|
| CP.1 | Web interface provides communication channel |
| CP.2 | Database stores feedback; Manager interface shows statistics |
| CP.3 | Manager interface enables viewing and responding to feedback |
| CP.4 | Integration with Sales Management provides behavior data |
```

---

## Validation Checklist

Before accepting the Software Glance output:

- [ ] Every CP appears in Traceability table with explanation
- [ ] Description is narrative style (3-5 sentences, not bullets)
- [ ] Mermaid UML diagram included showing system boundaries, actors, and interfaces
- [ ] No functional requirements or "shall" statements specified
- [ ] No Customer Needs specified (that's Step 3)
- [ ] No architecture patterns or technology choices (that's Step 4)
- [ ] System boundary clearly separates actors from external systems
- [ ] Each actor has a corresponding interface in the Interfaces table
- [ ] Data considerations address what CPs require

> **Scope Violation Check:** If output contains user stories, detailed features, architecture decisions, or requirement specifications, reject and regenerate focusing only on the abstract solution view.

---

## Process Navigation

| Step | Skill | Status |
|------|-------|--------|
| 0 | business-context | ← Input |
| 1 | customer-problems | ← Input |
| **2** | **software-glance** | **Current** |
| 3 | customer-needs | → Next |
| 4 | [software-vision](software-vision.md) | 🔗 Drills down from this glance |
| 5 | functional-requirements | |

**Next:** Use the Software Glance output with `/problem-based-srs needs` to specify what outcomes the software must provide.

---

## Reference

- Gorski & Stadzisz (2016). *Problem-Based Software Requirements Specification*

**Version:** 1.2  
**Step:** 2 of 5  
**Next:** customer-needs skill
