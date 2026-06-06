CREATE TABLE `jarvis_memory` (
	`id` int AUTO_INCREMENT NOT NULL,
	`category` varchar(64) NOT NULL DEFAULT 'general',
	`title` varchar(255) NOT NULL,
	`content` text NOT NULL,
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `jarvis_memory_id` PRIMARY KEY(`id`)
);
