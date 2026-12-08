//                                                                                                  
export const SCHEMA_ORIGIN = {
  repository: 'linear/linear',
  commit: '4a8d94a542298412c543945e7da29e4cbc2a3326',
  path: 'packages/sdk/src/schema.graphql',
  sha256: '20cadd5061b0c95acbd0ecdb2b387023b1beb3be84c10c74d22b560f61cd8730',
} as const;
export const REQUIRED_SCHEMA = {
  Attachment: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    bodyData: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    externalUserCreator: {
      type: 'ExternalUser',
      args: {},
    },
    groupBySource: {
      type: 'Boolean!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    issue: {
      type: 'Issue!',
      args: {},
    },
    metadata: {
      type: 'JSONObject!',
      args: {},
    },
    originalIssue: {
      type: 'Issue',
      args: {},
    },
    source: {
      type: 'JSONObject',
      args: {},
    },
    sourceType: {
      type: 'String',
      args: {},
    },
    subtitle: {
      type: 'String',
      args: {},
    },
    title: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
  },
  User: {
    id: {
      type: 'ID!',
      args: {},
    },
    active: {
      type: 'Boolean!',
      args: {},
    },
    admin: {
      type: 'Boolean!',
      args: {},
    },
    app: {
      type: 'Boolean!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    avatarUrl: {
      type: 'String',
      args: {},
    },
    canAccessAnyPublicTeam: {
      type: 'Boolean!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    createdIssueCount: {
      type: 'Int!',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    disableReason: {
      type: 'String',
      args: {},
    },
    displayName: {
      type: 'String!',
      args: {},
    },
    email: {
      type: 'String!',
      args: {},
    },
    gitHubUserId: {
      type: 'String',
      args: {},
    },
    guest: {
      type: 'Boolean!',
      args: {},
    },
    initials: {
      type: 'String!',
      args: {},
    },
    isAssignable: {
      type: 'Boolean!',
      args: {},
    },
    isMe: {
      type: 'Boolean!',
      args: {},
    },
    isMentionable: {
      type: 'Boolean!',
      args: {},
    },
    lastSeen: {
      type: 'DateTime',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    owner: {
      type: 'Boolean!',
      args: {},
    },
    statusEmoji: {
      type: 'String',
      args: {},
    },
    statusLabel: {
      type: 'String',
      args: {},
    },
    statusUntilAt: {
      type: 'DateTime',
      args: {},
    },
    timezone: {
      type: 'String',
      args: {},
    },
    title: {
      type: 'String',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
  },
  ExternalUser: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    avatarUrl: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    displayName: {
      type: 'String!',
      args: {},
    },
    email: {
      type: 'String',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    lastSeen: {
      type: 'DateTime',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  Issue: {
    id: {
      type: 'ID!',
      args: {},
    },
    addedToCycleAt: {
      type: 'DateTime',
      args: {},
    },
    addedToProjectAt: {
      type: 'DateTime',
      args: {},
    },
    addedToTeamAt: {
      type: 'DateTime',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    asksExternalUserRequester: {
      type: 'ExternalUser',
      args: {},
    },
    asksRequester: {
      type: 'User',
      args: {},
    },
    assignee: {
      type: 'User',
      args: {},
    },
    autoArchivedAt: {
      type: 'DateTime',
      args: {},
    },
    autoClosedAt: {
      type: 'DateTime',
      args: {},
    },
    boardOrder: {
      type: 'Float!',
      args: {},
    },
    botActor: {
      type: 'ActorBot',
      args: {},
    },
    branchName: {
      type: 'String!',
      args: {},
    },
    canceledAt: {
      type: 'DateTime',
      args: {},
    },
    completedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    customerTicketCount: {
      type: 'Int!',
      args: {},
    },
    cycle: {
      type: 'Cycle',
      args: {},
    },
    delegate: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    documentContent: {
      type: 'DocumentContent',
      args: {},
    },
    dueDate: {
      type: 'TimelessDate',
      args: {},
    },
    estimate: {
      type: 'Float',
      args: {},
    },
    externalUserCreator: {
      type: 'ExternalUser',
      args: {},
    },
    identifier: {
      type: 'String!',
      args: {},
    },
    inheritsSharedAccess: {
      type: 'Boolean!',
      args: {},
    },
    integrationSourceType: {
      type: 'IntegrationService',
      args: {},
    },
    labelIds: {
      type: '[String!]!',
      args: {},
    },
    number: {
      type: 'Float!',
      args: {},
    },
    parent: {
      type: 'Issue',
      args: {},
    },
    previousIdentifiers: {
      type: '[String!]!',
      args: {},
    },
    priority: {
      type: 'Float!',
      args: {},
    },
    priorityLabel: {
      type: 'String!',
      args: {},
    },
    prioritySortOrder: {
      type: 'Float!',
      args: {},
    },
    project: {
      type: 'Project',
      args: {},
    },
    projectMilestone: {
      type: 'ProjectMilestone',
      args: {},
    },
    reactionData: {
      type: 'JSONObject!',
      args: {},
    },
    slaBreachesAt: {
      type: 'DateTime',
      args: {},
    },
    slaHighRiskAt: {
      type: 'DateTime',
      args: {},
    },
    slaMediumRiskAt: {
      type: 'DateTime',
      args: {},
    },
    slaStartedAt: {
      type: 'DateTime',
      args: {},
    },
    slaType: {
      type: 'String',
      args: {},
    },
    snoozedBy: {
      type: 'User',
      args: {},
    },
    snoozedUntilAt: {
      type: 'DateTime',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    sourceComment: {
      type: 'Comment',
      args: {},
    },
    startedAt: {
      type: 'DateTime',
      args: {},
    },
    startedTriageAt: {
      type: 'DateTime',
      args: {},
    },
    state: {
      type: 'WorkflowState!',
      args: {},
    },
    subIssueSortOrder: {
      type: 'Float',
      args: {},
    },
    team: {
      type: 'Team!',
      args: {},
    },
    title: {
      type: 'String!',
      args: {},
    },
    trashed: {
      type: 'Boolean',
      args: {},
    },
    triagedAt: {
      type: 'DateTime',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    history: {
      type: 'IssueHistoryConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    stateHistory: {
      type: 'IssueStateSpanConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        last: 'Int',
      },
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    documents: {
      type: 'DocumentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'DocumentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    attachments: {
      type: 'AttachmentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'AttachmentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    formerAttachments: {
      type: 'AttachmentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'AttachmentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    relations: {
      type: 'IssueRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    inverseRelations: {
      type: 'IssueRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    labels: {
      type: 'IssueLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'IssueLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  Comment: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    body: {
      type: 'String!',
      args: {},
    },
    botActor: {
      type: 'ActorBot',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    documentContent: {
      type: 'DocumentContent',
      args: {},
    },
    documentContentId: {
      type: 'String',
      args: {},
    },
    editedAt: {
      type: 'DateTime',
      args: {},
    },
    externalUser: {
      type: 'ExternalUser',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    initiative: {
      type: 'Initiative',
      args: {},
    },
    initiativeId: {
      type: 'String',
      args: {},
    },
    initiativeUpdate: {
      type: 'InitiativeUpdate',
      args: {},
    },
    initiativeUpdateId: {
      type: 'String',
      args: {},
    },
    issue: {
      type: 'Issue',
      args: {},
    },
    issueId: {
      type: 'String',
      args: {},
    },
    onBehalfOf: {
      type: 'User',
      args: {},
    },
    parent: {
      type: 'Comment',
      args: {},
    },
    parentId: {
      type: 'String',
      args: {},
    },
    project: {
      type: 'Project',
      args: {},
    },
    projectId: {
      type: 'String',
      args: {},
    },
    projectUpdate: {
      type: 'ProjectUpdate',
      args: {},
    },
    projectUpdateId: {
      type: 'String',
      args: {},
    },
    quotedText: {
      type: 'String',
      args: {},
    },
    reactionData: {
      type: 'JSONObject!',
      args: {},
    },
    resolvedAt: {
      type: 'DateTime',
      args: {},
    },
    resolvingComment: {
      type: 'Comment',
      args: {},
    },
    resolvingCommentId: {
      type: 'String',
      args: {},
    },
    resolvingUser: {
      type: 'User',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    user: {
      type: 'User',
      args: {},
    },
    children: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  ActorBot: {
    avatarUrl: {
      type: 'String',
      args: {},
    },
    id: {
      type: 'ID',
      args: {},
    },
    name: {
      type: 'String',
      args: {},
    },
    subType: {
      type: 'String',
      args: {},
    },
    type: {
      type: 'String!',
      args: {},
    },
    userDisplayName: {
      type: 'String',
      args: {},
    },
  },
  DocumentContent: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    content: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    restoredAt: {
      type: 'DateTime',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  Initiative: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String',
      args: {},
    },
    completedAt: {
      type: 'DateTime',
      args: {},
    },
    content: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    documentContent: {
      type: 'DocumentContent',
      args: {},
    },
    frequencyResolution: {
      type: 'FrequencyResolutionType!',
      args: {},
    },
    health: {
      type: 'InitiativeUpdateHealthType',
      args: {},
    },
    healthUpdatedAt: {
      type: 'DateTime',
      args: {},
    },
    icon: {
      type: 'String',
      args: {},
    },
    labelIds: {
      type: '[String!]!',
      args: {},
    },
    lastUpdate: {
      type: 'InitiativeUpdate',
      args: {},
    },
    leadTeam: {
      type: 'Team',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    owner: {
      type: 'User',
      args: {},
    },
    parentInitiative: {
      type: 'Initiative',
      args: {},
    },
    priority: {
      type: 'Int!',
      args: {},
    },
    prioritySortOrder: {
      type: 'Float!',
      args: {},
    },
    slugId: {
      type: 'String!',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    startedAt: {
      type: 'DateTime',
      args: {},
    },
    status: {
      type: 'InitiativeStatus!',
      args: {},
    },
    targetDate: {
      type: 'TimelessDate',
      args: {},
    },
    targetDateResolution: {
      type: 'DateResolutionType',
      args: {},
    },
    trashed: {
      type: 'Boolean',
      args: {},
    },
    updateReminderFrequency: {
      type: 'Float',
      args: {},
    },
    updateReminderFrequencyInWeeks: {
      type: 'Float',
      args: {},
    },
    updateRemindersDay: {
      type: 'Day',
      args: {},
    },
    updateRemindersHour: {
      type: 'Float',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    visibility: {
      type: 'InitiativeVisibility!',
      args: {},
    },
    documents: {
      type: 'DocumentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'DocumentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projects: {
      type: 'ProjectConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        includeSubInitiatives: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[ProjectSortInput!]',
      },
    },
    initiativeUpdates: {
      type: 'InitiativeUpdateConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    history: {
      type: 'InitiativeHistoryConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    links: {
      type: 'EntityExternalLinkConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    labels: {
      type: 'InitiativeLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'InitiativeLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  InitiativeUpdate: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    body: {
      type: 'String!',
      args: {},
    },
    commentCount: {
      type: 'Int!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    diff: {
      type: 'JSONObject',
      args: {},
    },
    diffMarkdown: {
      type: 'String',
      args: {},
    },
    editedAt: {
      type: 'DateTime',
      args: {},
    },
    health: {
      type: 'InitiativeUpdateHealthType!',
      args: {},
    },
    initiative: {
      type: 'Initiative!',
      args: {},
    },
    isDiffHidden: {
      type: 'Boolean!',
      args: {},
    },
    isStale: {
      type: 'Boolean!',
      args: {},
    },
    reactionData: {
      type: 'JSONObject!',
      args: {},
    },
    slugId: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    user: {
      type: 'User!',
      args: {},
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  Project: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    autoArchivedAt: {
      type: 'DateTime',
      args: {},
    },
    canceledAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    completedAt: {
      type: 'DateTime',
      args: {},
    },
    completedIssueCountHistory: {
      type: '[Float!]!',
      args: {},
    },
    completedScopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    content: {
      type: 'String',
      args: {},
    },
    convertedFromIssue: {
      type: 'Issue',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String!',
      args: {},
    },
    documentContent: {
      type: 'DocumentContent',
      args: {},
    },
    frequencyResolution: {
      type: 'FrequencyResolutionType!',
      args: {},
    },
    health: {
      type: 'ProjectUpdateHealthType',
      args: {},
    },
    healthUpdatedAt: {
      type: 'DateTime',
      args: {},
    },
    icon: {
      type: 'String',
      args: {},
    },
    inProgressScopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    issueCountHistory: {
      type: '[Float!]!',
      args: {},
    },
    labelIds: {
      type: '[String!]!',
      args: {},
    },
    lastUpdate: {
      type: 'ProjectUpdate',
      args: {},
    },
    lead: {
      type: 'User',
      args: {},
    },
    microsoftTeamsChannelId: {
      type: 'String',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    priority: {
      type: 'Int!',
      args: {},
    },
    priorityLabel: {
      type: 'String!',
      args: {},
    },
    prioritySortOrder: {
      type: 'Float!',
      args: {},
    },
    progress: {
      type: 'Float!',
      args: {},
    },
    projectUpdateRemindersPausedUntilAt: {
      type: 'DateTime',
      args: {},
    },
    resourceCount: {
      type: 'Int!',
      args: {},
    },
    scope: {
      type: 'Float!',
      args: {},
    },
    scopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    slackChannelId: {
      type: 'String',
      args: {},
    },
    slackIssueComments: {
      type: 'Boolean!',
      args: {},
    },
    slackIssueStatuses: {
      type: 'Boolean!',
      args: {},
    },
    slackNewIssue: {
      type: 'Boolean!',
      args: {},
    },
    slugId: {
      type: 'String!',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    startDate: {
      type: 'TimelessDate',
      args: {},
    },
    startDateResolution: {
      type: 'DateResolutionType',
      args: {},
    },
    startedAt: {
      type: 'DateTime',
      args: {},
    },
    state: {
      type: 'String!',
      args: {},
    },
    status: {
      type: 'ProjectStatus!',
      args: {},
    },
    targetDate: {
      type: 'TimelessDate',
      args: {},
    },
    targetDateResolution: {
      type: 'DateResolutionType',
      args: {},
    },
    trashed: {
      type: 'Boolean',
      args: {},
    },
    updateReminderFrequency: {
      type: 'Float',
      args: {},
    },
    updateReminderFrequencyInWeeks: {
      type: 'Float',
      args: {},
    },
    updateRemindersDay: {
      type: 'Day',
      args: {},
    },
    updateRemindersHour: {
      type: 'Float',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    teams: {
      type: 'TeamConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'TeamFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectMilestones: {
      type: 'ProjectMilestoneConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectMilestoneFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    initiatives: {
      type: 'InitiativeConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    initiativeToProjects: {
      type: 'InitiativeToProjectConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    documents: {
      type: 'DocumentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'DocumentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectUpdates: {
      type: 'ProjectUpdateConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    history: {
      type: 'ProjectHistoryConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    attachments: {
      type: 'ProjectAttachmentConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    externalLinks: {
      type: 'EntityExternalLinkConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    relations: {
      type: 'ProjectRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    inverseRelations: {
      type: 'ProjectRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    labels: {
      type: 'ProjectLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  ProjectUpdate: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    body: {
      type: 'String!',
      args: {},
    },
    commentCount: {
      type: 'Int!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    diff: {
      type: 'JSONObject',
      args: {},
    },
    diffMarkdown: {
      type: 'String',
      args: {},
    },
    editedAt: {
      type: 'DateTime',
      args: {},
    },
    health: {
      type: 'ProjectUpdateHealthType!',
      args: {},
    },
    isDiffHidden: {
      type: 'Boolean!',
      args: {},
    },
    isStale: {
      type: 'Boolean!',
      args: {},
    },
    project: {
      type: 'Project!',
      args: {},
    },
    reactionData: {
      type: 'JSONObject!',
      args: {},
    },
    shortSummary: {
      type: 'String',
      args: {},
    },
    slugId: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    user: {
      type: 'User!',
      args: {},
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  Cycle: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    autoArchivedAt: {
      type: 'DateTime',
      args: {},
    },
    completedAt: {
      type: 'DateTime',
      args: {},
    },
    completedIssueCountHistory: {
      type: '[Float!]!',
      args: {},
    },
    completedScopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    endsAt: {
      type: 'DateTime!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    inProgressScopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    inheritedFrom: {
      type: 'Cycle',
      args: {},
    },
    isActive: {
      type: 'Boolean!',
      args: {},
    },
    isFuture: {
      type: 'Boolean!',
      args: {},
    },
    isNext: {
      type: 'Boolean!',
      args: {},
    },
    isPast: {
      type: 'Boolean!',
      args: {},
    },
    isPrevious: {
      type: 'Boolean!',
      args: {},
    },
    issueCountHistory: {
      type: '[Float!]!',
      args: {},
    },
    name: {
      type: 'String',
      args: {},
    },
    number: {
      type: 'Float!',
      args: {},
    },
    progress: {
      type: 'Float!',
      args: {},
    },
    scopeHistory: {
      type: '[Float!]!',
      args: {},
    },
    startsAt: {
      type: 'DateTime!',
      args: {},
    },
    team: {
      type: 'Team!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  Team: {
    id: {
      type: 'ID!',
      args: {},
    },
    activeCycle: {
      type: 'Cycle',
      args: {},
    },
    aiDiscussionSummariesEnabled: {
      type: 'Boolean!',
      args: {},
    },
    aiThreadSummariesEnabled: {
      type: 'Boolean!',
      args: {},
    },
    allMembersCanJoin: {
      type: 'Boolean',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    autoArchivePeriod: {
      type: 'Float!',
      args: {},
    },
    autoCloseChildIssues: {
      type: 'Boolean',
      args: {},
    },
    autoCloseParentIssues: {
      type: 'Boolean',
      args: {},
    },
    autoClosePeriod: {
      type: 'Float',
      args: {},
    },
    autoCloseStateId: {
      type: 'String',
      args: {},
    },
    color: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    cycleCalenderUrl: {
      type: 'String!',
      args: {},
    },
    cycleCooldownTime: {
      type: 'Float!',
      args: {},
    },
    cycleDuration: {
      type: 'Float!',
      args: {},
    },
    cycleIssueAutoAssignCompleted: {
      type: 'Boolean!',
      args: {},
    },
    cycleIssueAutoAssignStarted: {
      type: 'Boolean!',
      args: {},
    },
    cycleLockToActive: {
      type: 'Boolean!',
      args: {},
    },
    cycleStartDay: {
      type: 'Float!',
      args: {},
    },
    cyclesEnabled: {
      type: 'Boolean!',
      args: {},
    },
    defaultIssueEstimate: {
      type: 'Float!',
      args: {},
    },
    defaultIssueState: {
      type: 'WorkflowState',
      args: {},
    },
    defaultTemplateForMembersId: {
      type: 'String',
      args: {},
    },
    defaultTemplateForNonMembersId: {
      type: 'String',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    displayName: {
      type: 'String!',
      args: {},
    },
    draftWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    groupIssueHistory: {
      type: 'Boolean!',
      args: {},
    },
    icon: {
      type: 'String',
      args: {},
    },
    inheritIssueEstimation: {
      type: 'Boolean!',
      args: {},
    },
    inheritWorkflowStatuses: {
      type: 'Boolean!',
      args: {},
    },
    initiativesEnabled: {
      type: 'Boolean!',
      args: {},
    },
    issueEstimationAllowZero: {
      type: 'Boolean!',
      args: {},
    },
    issueEstimationExtended: {
      type: 'Boolean!',
      args: {},
    },
    issueEstimationType: {
      type: 'String!',
      args: {},
    },
    issueOrderingNoPriorityFirst: {
      type: 'Boolean!',
      args: {},
    },
    issueSortOrderDefaultToBottom: {
      type: 'Boolean!',
      args: {},
    },
    key: {
      type: 'String!',
      args: {},
    },
    ledInitiativeCount: {
      type: 'Int!',
      args: {},
    },
    markedAsDuplicateWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    mergeWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    mergeableWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    parent: {
      type: 'Team',
      args: {},
    },
    private: {
      type: 'Boolean!',
      args: {},
    },
    requirePriorityToLeaveTriage: {
      type: 'Boolean!',
      args: {},
    },
    retiredAt: {
      type: 'DateTime',
      args: {},
    },
    reviewWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    scimGroupName: {
      type: 'String',
      args: {},
    },
    scimManaged: {
      type: 'Boolean!',
      args: {},
    },
    setIssueSortOrderOnStateChange: {
      type: 'String!',
      args: {},
    },
    slackIssueComments: {
      type: 'Boolean!',
      args: {},
    },
    slackIssueStatuses: {
      type: 'Boolean!',
      args: {},
    },
    slackNewIssue: {
      type: 'Boolean!',
      args: {},
    },
    startWorkflowState: {
      type: 'WorkflowState',
      args: {},
    },
    timezone: {
      type: 'String!',
      args: {},
    },
    triageEnabled: {
      type: 'Boolean!',
      args: {},
    },
    triageIssueState: {
      type: 'WorkflowState',
      args: {},
    },
    upcomingCycleCount: {
      type: 'Float!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    viewerCanJoin: {
      type: 'Boolean!',
      args: {},
    },
    viewerCanLeave: {
      type: 'Boolean!',
      args: {},
    },
    visibility: {
      type: 'TeamVisibility!',
      args: {},
    },
  },
  Document: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String',
      args: {},
    },
    content: {
      type: 'String',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    documentContentId: {
      type: 'String',
      args: {},
    },
    hiddenAt: {
      type: 'DateTime',
      args: {},
    },
    icon: {
      type: 'String',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    initiative: {
      type: 'Initiative',
      args: {},
    },
    issue: {
      type: 'Issue',
      args: {},
    },
    owner: {
      type: 'User',
      args: {},
    },
    project: {
      type: 'Project',
      args: {},
    },
    slugId: {
      type: 'String!',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    title: {
      type: 'String!',
      args: {},
    },
    trashed: {
      type: 'Boolean',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    updatedBy: {
      type: 'User',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
    workspaceAccess: {
      type: 'DocumentShareRole',
      args: {},
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
  },
  EntityExternalLink: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    initiative: {
      type: 'Initiative',
      args: {},
    },
    label: {
      type: 'String!',
      args: {},
    },
    project: {
      type: 'Project',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
  },
  InitiativeHistory: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    entries: {
      type: 'JSONObject!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    initiative: {
      type: 'Initiative!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  InitiativeLabel: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    groupType: {
      type: 'LabelGroupType',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    isGroup: {
      type: 'Boolean!',
      args: {},
    },
    lastAppliedAt: {
      type: 'DateTime',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    parent: {
      type: 'InitiativeLabel',
      args: {},
    },
    retiredBy: {
      type: 'User',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  InitiativeToProject: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    initiative: {
      type: 'Initiative!',
      args: {},
    },
    project: {
      type: 'Project!',
      args: {},
    },
    sortOrder: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  ProjectMilestone: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    documentContent: {
      type: 'DocumentContent',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    progress: {
      type: 'Float!',
      args: {},
    },
    project: {
      type: 'Project!',
      args: {},
    },
    sortOrder: {
      type: 'Float!',
      args: {},
    },
    status: {
      type: 'ProjectMilestoneStatus!',
      args: {},
    },
    targetDate: {
      type: 'TimelessDate',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  WorkflowState: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    inheritedFrom: {
      type: 'WorkflowState',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    position: {
      type: 'Float!',
      args: {},
    },
    team: {
      type: 'Team!',
      args: {},
    },
    type: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  IssueHistory: {
    actor: {
      type: 'User',
      args: {},
    },
    actorId: {
      type: 'String',
      args: {},
    },
    actors: {
      type: '[User!]',
      args: {},
    },
    addedLabelIds: {
      type: '[String!]',
      args: {},
    },
    addedLabels: {
      type: '[IssueLabel!]',
      args: {},
    },
    addedToReleaseIds: {
      type: '[String!]',
      args: {},
    },
    archived: {
      type: 'Boolean',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    attachment: {
      type: 'Attachment',
      args: {},
    },
    attachmentId: {
      type: 'String',
      args: {},
    },
    autoArchived: {
      type: 'Boolean',
      args: {},
    },
    autoClosed: {
      type: 'Boolean',
      args: {},
    },
    botActor: {
      type: 'ActorBot',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    customerNeedId: {
      type: 'String',
      args: {},
    },
    descriptionUpdatedBy: {
      type: '[User!]',
      args: {},
    },
    fromAssignee: {
      type: 'User',
      args: {},
    },
    fromAssigneeId: {
      type: 'String',
      args: {},
    },
    fromCycle: {
      type: 'Cycle',
      args: {},
    },
    fromCycleId: {
      type: 'String',
      args: {},
    },
    fromDelegate: {
      type: 'User',
      args: {},
    },
    fromDueDate: {
      type: 'TimelessDate',
      args: {},
    },
    fromEstimate: {
      type: 'Float',
      args: {},
    },
    fromParent: {
      type: 'Issue',
      args: {},
    },
    fromParentId: {
      type: 'String',
      args: {},
    },
    fromPriority: {
      type: 'Float',
      args: {},
    },
    fromProject: {
      type: 'Project',
      args: {},
    },
    fromProjectId: {
      type: 'String',
      args: {},
    },
    fromProjectMilestone: {
      type: 'ProjectMilestone',
      args: {},
    },
    fromSlaBreached: {
      type: 'Boolean',
      args: {},
    },
    fromSlaBreachesAt: {
      type: 'DateTime',
      args: {},
    },
    fromSlaStartedAt: {
      type: 'DateTime',
      args: {},
    },
    fromSlaType: {
      type: 'String',
      args: {},
    },
    fromState: {
      type: 'WorkflowState',
      args: {},
    },
    fromStateId: {
      type: 'String',
      args: {},
    },
    fromTeam: {
      type: 'Team',
      args: {},
    },
    fromTeamId: {
      type: 'String',
      args: {},
    },
    fromTitle: {
      type: 'String',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    issue: {
      type: 'Issue!',
      args: {},
    },
    issueImport: {
      type: 'IssueImport',
      args: {},
    },
    removedFromReleaseIds: {
      type: '[String!]',
      args: {},
    },
    removedLabelIds: {
      type: '[String!]',
      args: {},
    },
    removedLabels: {
      type: '[IssueLabel!]',
      args: {},
    },
    toAssignee: {
      type: 'User',
      args: {},
    },
    toAssigneeId: {
      type: 'String',
      args: {},
    },
    toConvertedProject: {
      type: 'Project',
      args: {},
    },
    toConvertedProjectId: {
      type: 'String',
      args: {},
    },
    toCycle: {
      type: 'Cycle',
      args: {},
    },
    toCycleId: {
      type: 'String',
      args: {},
    },
    toDelegate: {
      type: 'User',
      args: {},
    },
    toDueDate: {
      type: 'TimelessDate',
      args: {},
    },
    toEstimate: {
      type: 'Float',
      args: {},
    },
    toParent: {
      type: 'Issue',
      args: {},
    },
    toParentId: {
      type: 'String',
      args: {},
    },
    toPriority: {
      type: 'Float',
      args: {},
    },
    toProject: {
      type: 'Project',
      args: {},
    },
    toProjectId: {
      type: 'String',
      args: {},
    },
    toProjectMilestone: {
      type: 'ProjectMilestone',
      args: {},
    },
    toSlaBreached: {
      type: 'Boolean',
      args: {},
    },
    toSlaBreachesAt: {
      type: 'DateTime',
      args: {},
    },
    toSlaStartedAt: {
      type: 'DateTime',
      args: {},
    },
    toSlaType: {
      type: 'String',
      args: {},
    },
    toState: {
      type: 'WorkflowState',
      args: {},
    },
    toStateId: {
      type: 'String',
      args: {},
    },
    toTeam: {
      type: 'Team',
      args: {},
    },
    toTeamId: {
      type: 'String',
      args: {},
    },
    toTitle: {
      type: 'String',
      args: {},
    },
    trashed: {
      type: 'Boolean',
      args: {},
    },
    triageResponsibilityAutoAssigned: {
      type: 'Boolean',
      args: {},
    },
    triageResponsibilityNotifiedUsers: {
      type: '[User!]',
      args: {},
    },
    triageResponsibilityTeam: {
      type: 'Team',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    updatedDescription: {
      type: 'Boolean',
      args: {},
    },
  },
  IssueLabel: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    groupType: {
      type: 'LabelGroupType',
      args: {},
    },
    inheritedFrom: {
      type: 'IssueLabel',
      args: {},
    },
    isGroup: {
      type: 'Boolean!',
      args: {},
    },
    lastAppliedAt: {
      type: 'DateTime',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    parent: {
      type: 'IssueLabel',
      args: {},
    },
    retiredBy: {
      type: 'User',
      args: {},
    },
    team: {
      type: 'Team',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  IssueImport: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creatorId: {
      type: 'String',
      args: {},
    },
    displayName: {
      type: 'String!',
      args: {},
    },
    error: {
      type: 'String',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    progress: {
      type: 'Float',
      args: {},
    },
    service: {
      type: 'String!',
      args: {},
    },
    status: {
      type: 'String!',
      args: {},
    },
    teamName: {
      type: 'String',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  IssueRelation: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    issue: {
      type: 'Issue!',
      args: {},
    },
    relatedIssue: {
      type: 'Issue!',
      args: {},
    },
    type: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  IssueStateSpan: {
    endedAt: {
      type: 'DateTime',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    startedAt: {
      type: 'DateTime!',
      args: {},
    },
    state: {
      type: 'WorkflowState',
      args: {},
    },
    stateId: {
      type: 'ID!',
      args: {},
    },
  },
  ProjectStatus: {
    id: {
      type: 'ID!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    indefinite: {
      type: 'Boolean!',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    position: {
      type: 'Float!',
      args: {},
    },
    type: {
      type: 'ProjectStatusType!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  ProjectAttachment: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    metadata: {
      type: 'JSONObject!',
      args: {},
    },
    source: {
      type: 'JSONObject',
      args: {},
    },
    sourceType: {
      type: 'String',
      args: {},
    },
    subtitle: {
      type: 'String',
      args: {},
    },
    title: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    url: {
      type: 'String!',
      args: {},
    },
  },
  ProjectHistory: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    entries: {
      type: 'JSONObject!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    project: {
      type: 'Project!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  ProjectLabel: {
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    color: {
      type: 'String!',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    creator: {
      type: 'User',
      args: {},
    },
    description: {
      type: 'String',
      args: {},
    },
    groupType: {
      type: 'LabelGroupType',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    inheritedFrom: {
      type: 'ProjectLabel',
      args: {},
    },
    isGroup: {
      type: 'Boolean!',
      args: {},
    },
    lastAppliedAt: {
      type: 'DateTime',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    parent: {
      type: 'ProjectLabel',
      args: {},
    },
    retiredBy: {
      type: 'User',
      args: {},
    },
    team: {
      type: 'Team',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
  },
  ProjectRelation: {
    anchorType: {
      type: 'String!',
      args: {},
    },
    archivedAt: {
      type: 'DateTime',
      args: {},
    },
    createdAt: {
      type: 'DateTime!',
      args: {},
    },
    id: {
      type: 'ID!',
      args: {},
    },
    project: {
      type: 'Project!',
      args: {},
    },
    projectMilestone: {
      type: 'ProjectMilestone',
      args: {},
    },
    relatedAnchorType: {
      type: 'String!',
      args: {},
    },
    relatedProject: {
      type: 'Project!',
      args: {},
    },
    relatedProjectMilestone: {
      type: 'ProjectMilestone',
      args: {},
    },
    type: {
      type: 'String!',
      args: {},
    },
    updatedAt: {
      type: 'DateTime!',
      args: {},
    },
    user: {
      type: 'User',
      args: {},
    },
  },
  Query: {
    cycles: {
      type: 'CycleConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CycleFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    teams: {
      type: 'TeamConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'TeamFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    users: {
      type: 'UserConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'UserFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        includeDisabled: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[UserSortInput!]',
      },
    },
    issues: {
      type: 'IssueConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'IssueFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[IssueSortInput!]',
      },
    },
    projects: {
      type: 'ProjectConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[ProjectSortInput!]',
      },
    },
    initiatives: {
      type: 'InitiativeConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'InitiativeFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[InitiativeSortInput!]',
      },
    },
    documents: {
      type: 'DocumentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'DocumentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
        sort: '[DocumentSortInput!]',
      },
    },
    comments: {
      type: 'CommentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'CommentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    issueLabels: {
      type: 'IssueLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'IssueLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    workflowStates: {
      type: 'WorkflowStateConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'WorkflowStateFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectLabels: {
      type: 'ProjectLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    initiativeLabels: {
      type: 'InitiativeLabelConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'InitiativeLabelFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectStatuses: {
      type: 'ProjectStatusConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    issue: {
      type: 'Issue!',
      args: {
        id: 'String!',
      },
    },
    project: {
      type: 'Project!',
      args: {
        id: 'String!',
      },
    },
    initiative: {
      type: 'Initiative!',
      args: {
        id: 'String!',
      },
    },
    document: {
      type: 'Document!',
      args: {
        id: 'String!',
      },
    },
    projectUpdate: {
      type: 'ProjectUpdate!',
      args: {
        id: 'String!',
        projectId: 'String',
      },
    },
    initiativeUpdate: {
      type: 'InitiativeUpdate!',
      args: {
        id: 'String!',
      },
    },
    comment: {
      type: 'Comment!',
      args: {
        hash: 'String',
        id: 'String',
      },
    },
    organization: {
      type: 'Organization!',
      args: {},
    },
    attachments: {
      type: 'AttachmentConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'AttachmentFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    initiativeToProjects: {
      type: 'InitiativeToProjectConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    initiativeUpdates: {
      type: 'InitiativeUpdateConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'InitiativeUpdateFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    issueRelations: {
      type: 'IssueRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectMilestones: {
      type: 'ProjectMilestoneConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectMilestoneFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectRelations: {
      type: 'ProjectRelationConnection!',
      args: {
        after: 'String',
        before: 'String',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    projectUpdates: {
      type: 'ProjectUpdateConnection!',
      args: {
        after: 'String',
        before: 'String',
        filter: 'ProjectUpdateFilter',
        first: 'Int',
        includeArchived: 'Boolean',
        last: 'Int',
        orderBy: 'PaginationOrderBy',
      },
    },
    viewer: {
      type: 'User!',
      args: {},
    },
  },
  CycleConnection: {
    nodes: {
      type: '[Cycle!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  TeamConnection: {
    nodes: {
      type: '[Team!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  UserConnection: {
    nodes: {
      type: '[User!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  IssueConnection: {
    nodes: {
      type: '[Issue!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectConnection: {
    nodes: {
      type: '[Project!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  InitiativeConnection: {
    nodes: {
      type: '[Initiative!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  DocumentConnection: {
    nodes: {
      type: '[Document!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  CommentConnection: {
    nodes: {
      type: '[Comment!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  IssueLabelConnection: {
    nodes: {
      type: '[IssueLabel!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  WorkflowStateConnection: {
    nodes: {
      type: '[WorkflowState!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectLabelConnection: {
    nodes: {
      type: '[ProjectLabel!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  InitiativeLabelConnection: {
    nodes: {
      type: '[InitiativeLabel!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectStatusConnection: {
    nodes: {
      type: '[ProjectStatus!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  IssueHistoryConnection: {
    nodes: {
      type: '[IssueHistory!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  IssueStateSpanConnection: {
    nodes: {
      type: '[IssueStateSpan!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  AttachmentConnection: {
    nodes: {
      type: '[Attachment!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  IssueRelationConnection: {
    nodes: {
      type: '[IssueRelation!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectMilestoneConnection: {
    nodes: {
      type: '[ProjectMilestone!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  InitiativeToProjectConnection: {
    nodes: {
      type: '[InitiativeToProject!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectUpdateConnection: {
    nodes: {
      type: '[ProjectUpdate!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectHistoryConnection: {
    nodes: {
      type: '[ProjectHistory!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectAttachmentConnection: {
    nodes: {
      type: '[ProjectAttachment!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  EntityExternalLinkConnection: {
    nodes: {
      type: '[EntityExternalLink!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  ProjectRelationConnection: {
    nodes: {
      type: '[ProjectRelation!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  InitiativeUpdateConnection: {
    nodes: {
      type: '[InitiativeUpdate!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  InitiativeHistoryConnection: {
    nodes: {
      type: '[InitiativeHistory!]!',
      args: {},
    },
    pageInfo: {
      type: 'PageInfo!',
      args: {},
    },
  },
  PageInfo: {
    endCursor: {
      type: 'String',
      args: {},
    },
    hasNextPage: {
      type: 'Boolean!',
      args: {},
    },
  },
  Organization: {
    id: {
      type: 'ID!',
      args: {},
    },
    name: {
      type: 'String!',
      args: {},
    },
    urlKey: {
      type: 'String!',
      args: {},
    },
    previousUrlKeys: {
      type: '[String!]!',
      args: {},
    },
  },
} as const;
export const CONNECTIONS = [
  {
    id: 'projectUpdates',
    type: 'ProjectUpdate',
    field: 'projectUpdates',
    owner: 'Query',
    selection:
      'archivedAt body commentCount createdAt diff diffMarkdown editedAt health id isDiffHidden isStale project { id } reactionData shortSummary slugId updatedAt url user { id }',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projectRelations',
    type: 'ProjectRelation',
    field: 'projectRelations',
    owner: 'Query',
    selection:
      'anchorType archivedAt createdAt id project { id } projectMilestone { id } relatedAnchorType relatedProject { id } relatedProjectMilestone { id } type updatedAt user { id }',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'relatedProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'relatedProjectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projectMilestones',
    type: 'ProjectMilestone',
    field: 'projectMilestones',
    owner: 'Query',
    selection:
      'archivedAt createdAt description documentContent { archivedAt content createdAt id restoredAt updatedAt } id name progress project { id } sortOrder status targetDate updatedAt',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issueRelations',
    type: 'IssueRelation',
    field: 'issueRelations',
    owner: 'Query',
    selection: 'archivedAt createdAt id issue { id } relatedIssue { id } type updatedAt',
    references: [
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'relatedIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiativeUpdates',
    type: 'InitiativeUpdate',
    field: 'initiativeUpdates',
    owner: 'Query',
    selection:
      'archivedAt body commentCount createdAt diff diffMarkdown editedAt health id initiative { id } isDiffHidden isStale reactionData slugId updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiativeToProjects',
    type: 'InitiativeToProject',
    field: 'initiativeToProjects',
    owner: 'Query',
    selection: 'archivedAt createdAt id initiative { id } project { id } sortOrder updatedAt',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'attachments',
    type: 'Attachment',
    field: 'attachments',
    owner: 'Query',
    selection:
      'archivedAt bodyData createdAt creator { id } externalUserCreator { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } groupBySource id issue { id } metadata originalIssue { id } source sourceType subtitle title updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'originalIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'cycles',
    type: 'Cycle',
    field: 'cycles',
    owner: 'Query',
    selection:
      'archivedAt autoArchivedAt completedAt completedIssueCountHistory completedScopeHistory createdAt description endsAt id inProgressScopeHistory inheritedFrom { id } isActive isFuture isNext isPast isPrevious issueCountHistory name number progress scopeHistory startsAt team { id } updatedAt',
    references: [
      {
        field: 'inheritedFrom',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'teams',
    type: 'Team',
    field: 'teams',
    owner: 'Query',
    selection:
      'activeCycle { id } aiDiscussionSummariesEnabled aiThreadSummariesEnabled allMembersCanJoin archivedAt autoArchivePeriod autoCloseChildIssues autoCloseParentIssues autoClosePeriod autoCloseStateId color createdAt cycleCalenderUrl cycleCooldownTime cycleDuration cycleIssueAutoAssignCompleted cycleIssueAutoAssignStarted cycleLockToActive cycleStartDay cyclesEnabled defaultIssueEstimate defaultIssueState { id } defaultTemplateForMembersId defaultTemplateForNonMembersId description displayName draftWorkflowState { id } groupIssueHistory icon id inheritIssueEstimation inheritWorkflowStatuses initiativesEnabled issueEstimationAllowZero issueEstimationExtended issueEstimationType issueOrderingNoPriorityFirst issueSortOrderDefaultToBottom key ledInitiativeCount markedAsDuplicateWorkflowState { id } mergeWorkflowState { id } mergeableWorkflowState { id } name parent { id } private requirePriorityToLeaveTriage retiredAt reviewWorkflowState { id } scimGroupName scimManaged setIssueSortOrderOnStateChange slackIssueComments slackIssueStatuses slackNewIssue startWorkflowState { id } timezone triageEnabled triageIssueState { id } upcomingCycleCount updatedAt viewerCanJoin viewerCanLeave visibility',
    references: [
      {
        field: 'activeCycle',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'defaultIssueState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'draftWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'markedAsDuplicateWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'mergeWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'mergeableWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'parent',
        type: 'Team',
        many: false,
      },
      {
        field: 'reviewWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'startWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'triageIssueState',
        type: 'WorkflowState',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'users',
    type: 'User',
    field: 'users',
    owner: 'Query',
    selection:
      'active admin app archivedAt avatarUrl canAccessAnyPublicTeam createdAt createdIssueCount description disableReason displayName email gitHubUserId guest id initials isAssignable isMe isMentionable lastSeen name owner statusEmoji statusLabel statusUntilAt timezone title updatedAt url',
    references: [],
    includeArchived: true,
    includeDisabled: true,
  },
  {
    id: 'issues',
    type: 'Issue',
    field: 'issues',
    owner: 'Query',
    selection:
      'addedToCycleAt addedToProjectAt addedToTeamAt archivedAt asksExternalUserRequester { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } asksRequester { id } assignee { id } autoArchivedAt autoClosedAt boardOrder botActor { avatarUrl id name subType type userDisplayName } branchName canceledAt completedAt createdAt creator { id } customerTicketCount cycle { id } delegate { id } description documentContent { archivedAt content createdAt id restoredAt updatedAt } dueDate estimate externalUserCreator { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id identifier inheritsSharedAccess integrationSourceType labelIds number parent { id } previousIdentifiers priority priorityLabel prioritySortOrder project { id } projectMilestone { id } reactionData slaBreachesAt slaHighRiskAt slaMediumRiskAt slaStartedAt slaType snoozedBy { id } snoozedUntilAt sortOrder sourceComment { id } startedAt startedTriageAt state { id } subIssueSortOrder team { id } title trashed triagedAt updatedAt url',
    references: [
      {
        field: 'asksRequester',
        type: 'User',
        many: false,
      },
      {
        field: 'assignee',
        type: 'User',
        many: false,
      },
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'cycle',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'delegate',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Issue',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'snoozedBy',
        type: 'User',
        many: false,
      },
      {
        field: 'sourceComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'state',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projects',
    type: 'Project',
    field: 'projects',
    owner: 'Query',
    selection:
      'archivedAt autoArchivedAt canceledAt color completedAt completedIssueCountHistory completedScopeHistory content convertedFromIssue { id } createdAt creator { id } description documentContent { archivedAt content createdAt id restoredAt updatedAt } frequencyResolution health healthUpdatedAt icon id inProgressScopeHistory issueCountHistory labelIds lastUpdate { id } lead { id } microsoftTeamsChannelId name priority priorityLabel prioritySortOrder progress projectUpdateRemindersPausedUntilAt resourceCount scope scopeHistory slackChannelId slackIssueComments slackIssueStatuses slackNewIssue slugId sortOrder startDate startDateResolution startedAt state status { id } targetDate targetDateResolution trashed updateReminderFrequency updateReminderFrequencyInWeeks updateRemindersDay updateRemindersHour updatedAt url',
    references: [
      {
        field: 'convertedFromIssue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'lastUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'lead',
        type: 'User',
        many: false,
      },
      {
        field: 'status',
        type: 'ProjectStatus',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiatives',
    type: 'Initiative',
    field: 'initiatives',
    owner: 'Query',
    selection:
      'archivedAt color completedAt content createdAt creator { id } description documentContent { archivedAt content createdAt id restoredAt updatedAt } frequencyResolution health healthUpdatedAt icon id labelIds lastUpdate { id } leadTeam { id } name owner { id } parentInitiative { id } priority prioritySortOrder slugId sortOrder startedAt status targetDate targetDateResolution trashed updateReminderFrequency updateReminderFrequencyInWeeks updateRemindersDay updateRemindersHour updatedAt url visibility',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'lastUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'leadTeam',
        type: 'Team',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'parentInitiative',
        type: 'Initiative',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'documents',
    type: 'Document',
    field: 'documents',
    owner: 'Query',
    selection:
      'archivedAt color content createdAt creator { id } documentContentId hiddenAt icon id initiative { id } issue { id } owner { id } project { id } slugId sortOrder title trashed updatedAt updatedBy { id } url workspaceAccess',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'updatedBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'comments',
    type: 'Comment',
    field: 'comments',
    owner: 'Query',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issueLabels',
    type: 'IssueLabel',
    field: 'issueLabels',
    owner: 'Query',
    selection:
      'archivedAt color createdAt creator { id } description groupType id inheritedFrom { id } isGroup lastAppliedAt name parent { id } retiredBy { id } team { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'inheritedFrom',
        type: 'IssueLabel',
        many: false,
      },
      {
        field: 'parent',
        type: 'IssueLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'workflowStates',
    type: 'WorkflowState',
    field: 'workflowStates',
    owner: 'Query',
    selection:
      'archivedAt color createdAt description id inheritedFrom { id } name position team { id } type updatedAt',
    references: [
      {
        field: 'inheritedFrom',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projectLabels',
    type: 'ProjectLabel',
    field: 'projectLabels',
    owner: 'Query',
    selection:
      'archivedAt color createdAt creator { id } description groupType id inheritedFrom { id } isGroup lastAppliedAt name parent { id } retiredBy { id } team { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'inheritedFrom',
        type: 'ProjectLabel',
        many: false,
      },
      {
        field: 'parent',
        type: 'ProjectLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiativeLabels',
    type: 'InitiativeLabel',
    field: 'initiativeLabels',
    owner: 'Query',
    selection:
      'archivedAt color createdAt creator { id } description groupType id isGroup lastAppliedAt name parent { id } retiredBy { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'InitiativeLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projectStatuses',
    type: 'ProjectStatus',
    field: 'projectStatuses',
    owner: 'Query',
    selection: 'archivedAt color createdAt description id indefinite name position type updatedAt',
    references: [],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.history',
    type: 'IssueHistory',
    field: 'history',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'actor { id } actorId actors { id } addedLabelIds addedLabels { id } addedToReleaseIds archived archivedAt attachment { id } attachmentId autoArchived autoClosed botActor { avatarUrl id name subType type userDisplayName } createdAt customerNeedId descriptionUpdatedBy { id } fromAssignee { id } fromAssigneeId fromCycle { id } fromCycleId fromDelegate { id } fromDueDate fromEstimate fromParent { id } fromParentId fromPriority fromProject { id } fromProjectId fromProjectMilestone { id } fromSlaBreached fromSlaBreachesAt fromSlaStartedAt fromSlaType fromState { id } fromStateId fromTeam { id } fromTeamId fromTitle id issue { id } issueImport { archivedAt createdAt creatorId displayName error id progress service status teamName updatedAt } removedFromReleaseIds removedLabelIds removedLabels { id } toAssignee { id } toAssigneeId toConvertedProject { id } toConvertedProjectId toCycle { id } toCycleId toDelegate { id } toDueDate toEstimate toParent { id } toParentId toPriority toProject { id } toProjectId toProjectMilestone { id } toSlaBreached toSlaBreachesAt toSlaStartedAt toSlaType toState { id } toStateId toTeam { id } toTeamId toTitle trashed triageResponsibilityAutoAssigned triageResponsibilityNotifiedUsers { id } triageResponsibilityTeam { id } updatedAt updatedDescription',
    references: [
      {
        field: 'actor',
        type: 'User',
        many: false,
      },
      {
        field: 'actors',
        type: 'User',
        many: true,
      },
      {
        field: 'addedLabels',
        type: 'IssueLabel',
        many: true,
      },
      {
        field: 'attachment',
        type: 'Attachment',
        many: false,
      },
      {
        field: 'descriptionUpdatedBy',
        type: 'User',
        many: true,
      },
      {
        field: 'fromAssignee',
        type: 'User',
        many: false,
      },
      {
        field: 'fromCycle',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'fromDelegate',
        type: 'User',
        many: false,
      },
      {
        field: 'fromParent',
        type: 'Issue',
        many: false,
      },
      {
        field: 'fromProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'fromProjectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'fromState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'fromTeam',
        type: 'Team',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'removedLabels',
        type: 'IssueLabel',
        many: true,
      },
      {
        field: 'toAssignee',
        type: 'User',
        many: false,
      },
      {
        field: 'toConvertedProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'toCycle',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'toDelegate',
        type: 'User',
        many: false,
      },
      {
        field: 'toParent',
        type: 'Issue',
        many: false,
      },
      {
        field: 'toProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'toProjectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'toState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'toTeam',
        type: 'Team',
        many: false,
      },
      {
        field: 'triageResponsibilityNotifiedUsers',
        type: 'User',
        many: true,
      },
      {
        field: 'triageResponsibilityTeam',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.stateHistory',
    type: 'IssueStateSpan',
    field: 'stateHistory',
    owner: 'Issue',
    parentField: 'issue',
    selection: 'endedAt id startedAt state { id } stateId',
    references: [
      {
        field: 'state',
        type: 'WorkflowState',
        many: false,
      },
    ],
    includeArchived: false,
    includeDisabled: false,
  },
  {
    id: 'issue.comments',
    type: 'Comment',
    field: 'comments',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.documents',
    type: 'Document',
    field: 'documents',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'archivedAt color content createdAt creator { id } documentContentId hiddenAt icon id initiative { id } issue { id } owner { id } project { id } slugId sortOrder title trashed updatedAt updatedBy { id } url workspaceAccess',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'updatedBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.attachments',
    type: 'Attachment',
    field: 'attachments',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'archivedAt bodyData createdAt creator { id } externalUserCreator { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } groupBySource id issue { id } metadata originalIssue { id } source sourceType subtitle title updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'originalIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.formerAttachments',
    type: 'Attachment',
    field: 'formerAttachments',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'archivedAt bodyData createdAt creator { id } externalUserCreator { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } groupBySource id issue { id } metadata originalIssue { id } source sourceType subtitle title updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'originalIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.relations',
    type: 'IssueRelation',
    field: 'relations',
    owner: 'Issue',
    parentField: 'issue',
    selection: 'archivedAt createdAt id issue { id } relatedIssue { id } type updatedAt',
    references: [
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'relatedIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.inverseRelations',
    type: 'IssueRelation',
    field: 'inverseRelations',
    owner: 'Issue',
    parentField: 'issue',
    selection: 'archivedAt createdAt id issue { id } relatedIssue { id } type updatedAt',
    references: [
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'relatedIssue',
        type: 'Issue',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'issue.labels',
    type: 'IssueLabel',
    field: 'labels',
    owner: 'Issue',
    parentField: 'issue',
    selection:
      'archivedAt color createdAt creator { id } description groupType id inheritedFrom { id } isGroup lastAppliedAt name parent { id } retiredBy { id } team { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'inheritedFrom',
        type: 'IssueLabel',
        many: false,
      },
      {
        field: 'parent',
        type: 'IssueLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.teams',
    type: 'Team',
    field: 'teams',
    owner: 'Project',
    parentField: 'project',
    selection:
      'activeCycle { id } aiDiscussionSummariesEnabled aiThreadSummariesEnabled allMembersCanJoin archivedAt autoArchivePeriod autoCloseChildIssues autoCloseParentIssues autoClosePeriod autoCloseStateId color createdAt cycleCalenderUrl cycleCooldownTime cycleDuration cycleIssueAutoAssignCompleted cycleIssueAutoAssignStarted cycleLockToActive cycleStartDay cyclesEnabled defaultIssueEstimate defaultIssueState { id } defaultTemplateForMembersId defaultTemplateForNonMembersId description displayName draftWorkflowState { id } groupIssueHistory icon id inheritIssueEstimation inheritWorkflowStatuses initiativesEnabled issueEstimationAllowZero issueEstimationExtended issueEstimationType issueOrderingNoPriorityFirst issueSortOrderDefaultToBottom key ledInitiativeCount markedAsDuplicateWorkflowState { id } mergeWorkflowState { id } mergeableWorkflowState { id } name parent { id } private requirePriorityToLeaveTriage retiredAt reviewWorkflowState { id } scimGroupName scimManaged setIssueSortOrderOnStateChange slackIssueComments slackIssueStatuses slackNewIssue startWorkflowState { id } timezone triageEnabled triageIssueState { id } upcomingCycleCount updatedAt viewerCanJoin viewerCanLeave visibility',
    references: [
      {
        field: 'activeCycle',
        type: 'Cycle',
        many: false,
      },
      {
        field: 'defaultIssueState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'draftWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'markedAsDuplicateWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'mergeWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'mergeableWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'parent',
        type: 'Team',
        many: false,
      },
      {
        field: 'reviewWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'startWorkflowState',
        type: 'WorkflowState',
        many: false,
      },
      {
        field: 'triageIssueState',
        type: 'WorkflowState',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.projectMilestones',
    type: 'ProjectMilestone',
    field: 'projectMilestones',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt createdAt description documentContent { archivedAt content createdAt id restoredAt updatedAt } id name progress project { id } sortOrder status targetDate updatedAt',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.initiatives',
    type: 'Initiative',
    field: 'initiatives',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt color completedAt content createdAt creator { id } description documentContent { archivedAt content createdAt id restoredAt updatedAt } frequencyResolution health healthUpdatedAt icon id labelIds lastUpdate { id } leadTeam { id } name owner { id } parentInitiative { id } priority prioritySortOrder slugId sortOrder startedAt status targetDate targetDateResolution trashed updateReminderFrequency updateReminderFrequencyInWeeks updateRemindersDay updateRemindersHour updatedAt url visibility',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'lastUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'leadTeam',
        type: 'Team',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'parentInitiative',
        type: 'Initiative',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.initiativeToProjects',
    type: 'InitiativeToProject',
    field: 'initiativeToProjects',
    owner: 'Project',
    parentField: 'project',
    selection: 'archivedAt createdAt id initiative { id } project { id } sortOrder updatedAt',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.documents',
    type: 'Document',
    field: 'documents',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt color content createdAt creator { id } documentContentId hiddenAt icon id initiative { id } issue { id } owner { id } project { id } slugId sortOrder title trashed updatedAt updatedBy { id } url workspaceAccess',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'updatedBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.comments',
    type: 'Comment',
    field: 'comments',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.projectUpdates',
    type: 'ProjectUpdate',
    field: 'projectUpdates',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt body commentCount createdAt diff diffMarkdown editedAt health id isDiffHidden isStale project { id } reactionData shortSummary slugId updatedAt url user { id }',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.history',
    type: 'ProjectHistory',
    field: 'history',
    owner: 'Project',
    parentField: 'project',
    selection: 'archivedAt createdAt entries id project { id } updatedAt',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.attachments',
    type: 'ProjectAttachment',
    field: 'attachments',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt createdAt creator { id } id metadata source sourceType subtitle title updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.externalLinks',
    type: 'EntityExternalLink',
    field: 'externalLinks',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt createdAt creator { id } id initiative { id } label project { id } sortOrder updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.relations',
    type: 'ProjectRelation',
    field: 'relations',
    owner: 'Project',
    parentField: 'project',
    selection:
      'anchorType archivedAt createdAt id project { id } projectMilestone { id } relatedAnchorType relatedProject { id } relatedProjectMilestone { id } type updatedAt user { id }',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'relatedProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'relatedProjectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.inverseRelations',
    type: 'ProjectRelation',
    field: 'inverseRelations',
    owner: 'Project',
    parentField: 'project',
    selection:
      'anchorType archivedAt createdAt id project { id } projectMilestone { id } relatedAnchorType relatedProject { id } relatedProjectMilestone { id } type updatedAt user { id }',
    references: [
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'relatedProject',
        type: 'Project',
        many: false,
      },
      {
        field: 'relatedProjectMilestone',
        type: 'ProjectMilestone',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'project.labels',
    type: 'ProjectLabel',
    field: 'labels',
    owner: 'Project',
    parentField: 'project',
    selection:
      'archivedAt color createdAt creator { id } description groupType id inheritedFrom { id } isGroup lastAppliedAt name parent { id } retiredBy { id } team { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'inheritedFrom',
        type: 'ProjectLabel',
        many: false,
      },
      {
        field: 'parent',
        type: 'ProjectLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
      {
        field: 'team',
        type: 'Team',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.documents',
    type: 'Document',
    field: 'documents',
    owner: 'Initiative',
    parentField: 'initiative',
    selection:
      'archivedAt color content createdAt creator { id } documentContentId hiddenAt icon id initiative { id } issue { id } owner { id } project { id } slugId sortOrder title trashed updatedAt updatedBy { id } url workspaceAccess',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'owner',
        type: 'User',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'updatedBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.projects',
    type: 'Project',
    field: 'projects',
    owner: 'Initiative',
    parentField: 'initiative',
    selection:
      'archivedAt autoArchivedAt canceledAt color completedAt completedIssueCountHistory completedScopeHistory content convertedFromIssue { id } createdAt creator { id } description documentContent { archivedAt content createdAt id restoredAt updatedAt } frequencyResolution health healthUpdatedAt icon id inProgressScopeHistory issueCountHistory labelIds lastUpdate { id } lead { id } microsoftTeamsChannelId name priority priorityLabel prioritySortOrder progress projectUpdateRemindersPausedUntilAt resourceCount scope scopeHistory slackChannelId slackIssueComments slackIssueStatuses slackNewIssue slugId sortOrder startDate startDateResolution startedAt state status { id } targetDate targetDateResolution trashed updateReminderFrequency updateReminderFrequencyInWeeks updateRemindersDay updateRemindersHour updatedAt url',
    references: [
      {
        field: 'convertedFromIssue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'lastUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'lead',
        type: 'User',
        many: false,
      },
      {
        field: 'status',
        type: 'ProjectStatus',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.initiativeUpdates',
    type: 'InitiativeUpdate',
    field: 'initiativeUpdates',
    owner: 'Initiative',
    parentField: 'initiative',
    selection:
      'archivedAt body commentCount createdAt diff diffMarkdown editedAt health id initiative { id } isDiffHidden isStale reactionData slugId updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.history',
    type: 'InitiativeHistory',
    field: 'history',
    owner: 'Initiative',
    parentField: 'initiative',
    selection: 'archivedAt createdAt entries id initiative { id } updatedAt',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.links',
    type: 'EntityExternalLink',
    field: 'links',
    owner: 'Initiative',
    parentField: 'initiative',
    selection:
      'archivedAt createdAt creator { id } id initiative { id } label project { id } sortOrder updatedAt url',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiative.labels',
    type: 'InitiativeLabel',
    field: 'labels',
    owner: 'Initiative',
    parentField: 'initiative',
    selection:
      'archivedAt color createdAt creator { id } description groupType id isGroup lastAppliedAt name parent { id } retiredBy { id } updatedAt',
    references: [
      {
        field: 'creator',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'InitiativeLabel',
        many: false,
      },
      {
        field: 'retiredBy',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'document.comments',
    type: 'Comment',
    field: 'comments',
    owner: 'Document',
    parentField: 'document',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'projectUpdate.comments',
    type: 'Comment',
    field: 'comments',
    owner: 'ProjectUpdate',
    parentField: 'projectUpdate',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'initiativeUpdate.comments',
    type: 'Comment',
    field: 'comments',
    owner: 'InitiativeUpdate',
    parentField: 'initiativeUpdate',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
  {
    id: 'comment.children',
    type: 'Comment',
    field: 'children',
    owner: 'Comment',
    parentField: 'comment',
    selection:
      'archivedAt body botActor { avatarUrl id name subType type userDisplayName } createdAt documentContent { archivedAt content createdAt id restoredAt updatedAt } documentContentId editedAt externalUser { archivedAt avatarUrl createdAt displayName email id lastSeen name updatedAt } id initiative { id } initiativeId initiativeUpdate { id } initiativeUpdateId issue { id } issueId onBehalfOf { id } parent { id } parentId project { id } projectId projectUpdate { id } projectUpdateId quotedText reactionData resolvedAt resolvingComment { id } resolvingCommentId resolvingUser { id } updatedAt url user { id }',
    references: [
      {
        field: 'initiative',
        type: 'Initiative',
        many: false,
      },
      {
        field: 'initiativeUpdate',
        type: 'InitiativeUpdate',
        many: false,
      },
      {
        field: 'issue',
        type: 'Issue',
        many: false,
      },
      {
        field: 'onBehalfOf',
        type: 'User',
        many: false,
      },
      {
        field: 'parent',
        type: 'Comment',
        many: false,
      },
      {
        field: 'project',
        type: 'Project',
        many: false,
      },
      {
        field: 'projectUpdate',
        type: 'ProjectUpdate',
        many: false,
      },
      {
        field: 'resolvingComment',
        type: 'Comment',
        many: false,
      },
      {
        field: 'resolvingUser',
        type: 'User',
        many: false,
      },
      {
        field: 'user',
        type: 'User',
        many: false,
      },
    ],
    includeArchived: true,
    includeDisabled: false,
  },
] as const;
