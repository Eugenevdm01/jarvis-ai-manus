CREATE TABLE `google_oauth_tokens` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` varchar(64) NOT NULL,
	`accessToken` text NOT NULL,
	`refreshToken` text,
	`expiresAt` bigint NOT NULL,
	`scope` text,
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `google_oauth_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `google_oauth_tokens_userId_unique` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `jarvis_calendar_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`googleEventId` varchar(255) NOT NULL,
	`calendarId` varchar(255) NOT NULL DEFAULT 'primary',
	`title` varchar(500) NOT NULL,
	`description` text,
	`location` varchar(500),
	`startTime` bigint NOT NULL,
	`endTime` bigint NOT NULL,
	`isAllDay` int NOT NULL DEFAULT 0,
	`attendees` text,
	`status` varchar(32) DEFAULT 'confirmed',
	`syncedAt` bigint NOT NULL,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `jarvis_calendar_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `jarvis_calendar_events_googleEventId_unique` UNIQUE(`googleEventId`)
);
