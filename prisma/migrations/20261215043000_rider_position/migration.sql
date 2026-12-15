BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[RallyRiderPosition] (
    [Id] INT NOT NULL,
    [Latitude] DECIMAL(9,6) NOT NULL,
    [Longitude] DECIMAL(9,6) NOT NULL,
    [UpdatedAt] DATETIME2 NOT NULL CONSTRAINT [DF_RallyRiderPosition_UpdatedAt] DEFAULT getutcdate(),
    CONSTRAINT [PK_RallyRiderPosition] PRIMARY KEY CLUSTERED ([Id])
);

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRAN;
    THROW;
END CATCH
